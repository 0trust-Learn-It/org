import type { ActualState, FullConfig, PlanAction, RepoRole } from "./types.js";

export interface PlanOptions {
  mode: "reconcile" | "expire-grants";
  now?: Date;
}

export function buildPlan(
  config: FullConfig,
  actual: ActualState,
  options: PlanOptions
): PlanAction[] {
  const actions: PlanAction[] = [];
  const now = options.now ?? new Date();

  if (options.mode === "reconcile") {
    // 1. Teams & memberships
    for (const team of config.teams) {
      const current = actual.teams[team.slug];
      const desiredDescription = team.description ?? "";
      if (!current) {
        actions.push({
          kind: "team.create",
          slug: team.slug,
          name: team.name,
          description: desiredDescription,
          privacy: team.privacy,
          ...(team.parent_team_slug ? { parent_team_slug: team.parent_team_slug } : {}),
        });
      } else if (
        current.name !== team.name ||
        current.description !== desiredDescription ||
        current.privacy !== team.privacy
      ) {
        actions.push({
          kind: "team.update",
          slug: team.slug,
          name: team.name,
          description: desiredDescription,
          privacy: team.privacy,
        });
      }

      for (const username of team.maintainers) {
        if (current?.memberships[username] !== "maintainer") {
          actions.push({
            kind: "team.membership.set",
            slug: team.slug,
            username,
            role: "maintainer",
          });
        }
      }
      for (const username of team.members) {
        if (current?.memberships[username] !== "member") {
          actions.push({
            kind: "team.membership.set",
            slug: team.slug,
            username,
            role: "member",
          });
        }
      }
    }

    // 2. Repositories, settings, topics, and default labels
    for (const repo of config.repos) {
      const current = actual.repos[repo.name];
      const desiredDescription = repo.description ?? "";
      const hasIssues = repo.has_issues ?? true;
      const hasWiki = repo.has_wiki ?? false;
      const hasProjects = repo.has_projects ?? false;
      const deleteBranchOnMerge =
        repo.delete_branch_on_merge ?? config.org.defaults.delete_branch_on_merge;

      if (!current) {
        actions.push({
          kind: "repo.create",
          name: repo.name,
          description: desiredDescription,
          visibility: repo.visibility,
          ...(repo.template ? { template: repo.template } : {}),
          has_issues: hasIssues,
          has_wiki: hasWiki,
          has_projects: hasProjects,
          delete_branch_on_merge: deleteBranchOnMerge,
        });
      } else {
        const patch: Extract<PlanAction, { kind: "repo.update" }>["patch"] = {};
        if (current.description !== desiredDescription) patch.description = desiredDescription;
        if (current.has_issues !== hasIssues) patch.has_issues = hasIssues;
        if (current.has_wiki !== hasWiki) patch.has_wiki = hasWiki;
        if (current.has_projects !== hasProjects) patch.has_projects = hasProjects;
        if (current.delete_branch_on_merge !== deleteBranchOnMerge) {
          patch.delete_branch_on_merge = deleteBranchOnMerge;
        }
        if (current.visibility !== repo.visibility) {
          patch.private = repo.visibility === "private";
        }
        if (repo.archived !== undefined && current.archived !== repo.archived) {
          patch.archived = repo.archived;
        }
        if (Object.keys(patch).length > 0) {
          actions.push({ kind: "repo.update", name: repo.name, patch });
        }
      }

      if (repo.topics) {
        const desiredTopics = [...repo.topics].sort();
        const currentTopics = [...(current?.topics ?? [])].sort();
        if (JSON.stringify(desiredTopics) !== JSON.stringify(currentTopics)) {
          actions.push({ kind: "repo.topics.set", name: repo.name, topics: desiredTopics });
        }
      }

      for (const label of config.org.defaults.default_labels ?? []) {
        if (!current?.labels.includes(label.name)) {
          actions.push({ kind: "repo.label.create", name: repo.name, label });
        }
      }
    }

    // 3. Standing team -> repo role assignments (merged from teams/*.yaml & repos/*.yaml)
    const standingTeamRepoRoles = new Map<string, { team: string; repo: string; role: RepoRole }>();
    for (const team of config.teams) {
      for (const [repo, role] of Object.entries(team.repositories)) {
        standingTeamRepoRoles.set(`${team.slug}:${repo}`, { team: team.slug, repo, role });
      }
    }
    for (const repo of config.repos) {
      for (const [team, role] of Object.entries(repo.teams ?? {})) {
        standingTeamRepoRoles.set(`${team}:${repo.name}`, { team, repo: repo.name, role });
      }
    }
    for (const { team, repo, role } of standingTeamRepoRoles.values()) {
      const currentRole = actual.teams[team]?.repositories[repo] ?? actual.repos[repo]?.teams[team];
      if (currentRole !== role) {
        actions.push({ kind: "team.repo.set", team, repo, role });
      }
    }
  }

  // Standing roles declared in config must never be revoked by an expiring JIT grant.
  const standing = new Set<string>();
  for (const team of config.teams) {
    for (const repo of Object.keys(team.repositories)) standing.add(`${team.slug}:${repo}`);
  }
  for (const repo of config.repos) {
    for (const team of Object.keys(repo.teams ?? {})) standing.add(`${team}:${repo.name}`);
  }

  // 4. Time-bound JIT access grants (runs in both reconcile & expire-grants modes)
  for (const grant of config.accessGrants) {
    const expiresAt = new Date(grant.expires_at);
    const expired = now.getTime() >= expiresAt.getTime();

    if (grant.principal_type === "team") {
      const currentRole =
        actual.teams[grant.principal]?.repositories[grant.repository] ??
        actual.repos[grant.repository]?.teams[grant.principal];
      if (expired) {
        if (currentRole && !standing.has(`${grant.principal}:${grant.repository}`)) {
          actions.push({
            kind: "team.repo.revoke",
            team: grant.principal,
            repo: grant.repository,
            reason: `JIT grant "${grant.id}" expired at ${grant.expires_at}`,
          });
        }
      } else if (options.mode === "reconcile" && currentRole !== grant.role) {
        actions.push({
          kind: "team.repo.set",
          team: grant.principal,
          repo: grant.repository,
          role: grant.role,
        });
      }
    } else {
      const currentRole = actual.repos[grant.repository]?.collaborators[grant.principal];
      if (expired) {
        if (currentRole) {
          actions.push({
            kind: "user.repo.revoke",
            username: grant.principal,
            repo: grant.repository,
            reason: `JIT grant "${grant.id}" expired at ${grant.expires_at}`,
          });
        }
      } else if (options.mode === "reconcile" && currentRole !== grant.role) {
        actions.push({
          kind: "user.repo.set",
          username: grant.principal,
          repo: grant.repository,
          role: grant.role,
        });
      }
    }
  }

  return actions;
}

export function formatPlanMarkdown(actions: PlanAction[], mode: string): string {
  if (actions.length === 0) {
    return `### Org Reconciler Plan (\`${mode}\`)\n\nNo changes needed — live GitHub state matches \`config/\`.`;
  }

  const lines = [`### Org Reconciler Plan (\`${mode}\`)`, "", `${actions.length} planned action(s):`, ""];
  for (const action of actions) {
    switch (action.kind) {
      case "team.create":
        lines.push(`- ➕ **Create team** \`${action.slug}\` (privacy: \`${action.privacy}\`)`);
        break;
      case "team.update":
        lines.push(`- ✏️ **Update team** \`${action.slug}\` (privacy: \`${action.privacy}\`)`);
        break;
      case "team.membership.set":
        lines.push(
          `- 👤 **Set team member** \`${action.username}\` → \`${action.slug}\` as \`${action.role}\``
        );
        break;
      case "repo.create":
        lines.push(
          `- 📦 **Create repo** \`${action.name}\` (visibility: \`${action.visibility}\`${
            action.template ? `, template: \`${action.template}\`` : ""
          })`
        );
        break;
      case "repo.update":
        lines.push(
          `- ✏️ **Update repo** \`${action.name}\` (${Object.keys(action.patch).join(", ")})`
        );
        break;
      case "repo.topics.set":
        lines.push(`- 🏷️ **Set topics** on \`${action.name}\`: ${action.topics.map((t) => `\`${t}\``).join(", ")}`);
        break;
      case "repo.label.create":
        lines.push(`- 🏷️ **Create label** \`${action.label.name}\` on \`${action.name}\``);
        break;
      case "team.repo.set":
        lines.push(`- 🔐 **Grant team role** \`${action.team}\` → \`${action.repo}\` (\`${action.role}\`)`);
        break;
      case "team.repo.revoke":
        lines.push(`- 🚫 **Revoke team role** \`${action.team}\` from \`${action.repo}\` (${action.reason})`);
        break;
      case "user.repo.set":
        lines.push(`- 🔐 **Grant user role** \`${action.username}\` → \`${action.repo}\` (\`${action.role}\`)`);
        break;
      case "user.repo.revoke":
        lines.push(`- 🚫 **Revoke user role** \`${action.username}\` from \`${action.repo}\` (${action.reason})`);
        break;
    }
  }
  return lines.join("\n");
}
