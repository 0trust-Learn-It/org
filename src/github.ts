import fs from "node:fs";
import path from "node:path";
import { Octokit } from "octokit";
import type {
  ActualRepoState,
  ActualState,
  ActualTeamState,
  FullConfig,
  PlanAction,
  RepoRole,
} from "./types.js";

function isNotFound(err: unknown): boolean {
  return typeof err === "object" && err !== null && "status" in err && err.status === 404;
}

function normalizeTeamRole(perms?: {
  admin?: boolean;
  maintain?: boolean;
  push?: boolean;
  triage?: boolean;
  pull?: boolean;
}): RepoRole {
  if (perms?.admin) return "admin";
  if (perms?.maintain) return "maintain";
  if (perms?.push) return "push";
  if (perms?.triage) return "triage";
  return "pull";
}

function listFilesRecursive(dir: string, base = dir): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(full, base));
    } else if (entry.isFile()) {
      results.push(path.relative(base, full));
    }
  }
  return results;
}

export class GitHubAdapter {
  private readonly octokit: Octokit;
  private readonly org: string;
  private readonly rootDir: string;

  constructor(token: string, org: string, rootDir = process.cwd()) {
    this.octokit = new Octokit({ auth: token });
    this.org = org;
    this.rootDir = rootDir;
  }

  async readActualState(config: FullConfig): Promise<ActualState> {
    const teams: Record<string, ActualTeamState> = {};
    const repos: Record<string, ActualRepoState> = {};

    const teamSlugs = new Set<string>(config.teams.map((t) => t.slug));
    const repoNames = new Set<string>(config.repos.map((r) => r.name));
    for (const t of config.teams) {
      for (const r of Object.keys(t.repositories)) repoNames.add(r);
    }
    for (const r of config.repos) {
      for (const t of Object.keys(r.teams ?? {})) teamSlugs.add(t);
    }
    for (const g of config.accessGrants) {
      repoNames.add(g.repository);
      if (g.principal_type === "team") teamSlugs.add(g.principal);
    }

    for (const slug of teamSlugs) {
      try {
        const { data: team } = await this.octokit.rest.teams.getByName({
          org: this.org,
          team_slug: slug,
        });
        const memberships: Record<string, "maintainer" | "member"> = {};
        for (const role of ["maintainer", "member"] as const) {
          const members = await this.octokit.paginate(this.octokit.rest.teams.listMembersInOrg, {
            org: this.org,
            team_slug: slug,
            role,
            per_page: 100,
          });
          for (const m of members) {
            memberships[m.login] = role;
          }
        }
        const teamRepos = await this.octokit.paginate(this.octokit.rest.teams.listReposInOrg, {
          org: this.org,
          team_slug: slug,
          per_page: 100,
        });
        const repositories: Record<string, RepoRole> = {};
        for (const tr of teamRepos) {
          repositories[tr.name] = normalizeTeamRole(tr.permissions);
        }
        teams[slug] = {
          slug: team.slug,
          name: team.name,
          description: team.description ?? "",
          privacy: team.privacy === "secret" ? "secret" : "closed",
          memberships,
          repositories,
        };
      } catch (err) {
        if (!isNotFound(err)) throw err;
      }
    }

    for (const name of repoNames) {
      try {
        const { data: repo } = await this.octokit.rest.repos.get({
          owner: this.org,
          repo: name,
        });
        const labels = await this.octokit.paginate(this.octokit.rest.issues.listLabelsForRepo, {
          owner: this.org,
          repo: name,
          per_page: 100,
        });
        const repoTeams = await this.octokit.paginate(this.octokit.rest.repos.listTeams, {
          owner: this.org,
          repo: name,
          per_page: 100,
        });
        const teamsMap: Record<string, RepoRole> = {};
        for (const rt of repoTeams) {
          teamsMap[rt.slug] = normalizeTeamRole(rt.permissions);
        }
        const collaborators: Record<string, RepoRole> = {};
        const directGrantUsers = new Set(
          config.accessGrants
            .filter((g) => g.principal_type === "user" && g.repository === name)
            .map((g) => g.principal)
        );
        for (const username of directGrantUsers) {
          try {
            const { data: perm } = await this.octokit.rest.repos.getCollaboratorPermissionLevel({
              owner: this.org,
              repo: name,
              username,
            });
            const p = perm.permission;
            if (p === "admin" || p === "maintain" || p === "write" || p === "triage" || p === "read") {
              collaborators[username] = p === "write" ? "push" : p === "read" ? "pull" : p;
            }
          } catch (err) {
            if (!isNotFound(err)) throw err;
          }
        }
        repos[name] = {
          name: repo.name,
          description: repo.description ?? "",
          visibility: repo.private ? "private" : "public",
          has_issues: repo.has_issues ?? true,
          has_wiki: repo.has_wiki ?? false,
          has_projects: repo.has_projects ?? false,
          delete_branch_on_merge: repo.delete_branch_on_merge ?? true,
          topics: repo.topics ?? [],
          archived: repo.archived ?? false,
          labels: labels.map((l) => l.name),
          collaborators,
          teams: teamsMap,
        };
      } catch (err) {
        if (!isNotFound(err)) throw err;
      }
    }

    return { teams, repos };
  }

  async applyActions(actions: PlanAction[]): Promise<void> {
    for (const action of actions) {
      switch (action.kind) {
        case "team.create": {
          let parentTeamId: number | undefined;
          if (action.parent_team_slug) {
            const { data: parent } = await this.octokit.rest.teams.getByName({
              org: this.org,
              team_slug: action.parent_team_slug,
            });
            parentTeamId = parent.id;
          }
          await this.octokit.rest.teams.create({
            org: this.org,
            name: action.name,
            description: action.description,
            privacy: action.privacy,
            ...(parentTeamId ? { parent_team_id: parentTeamId } : {}),
          });
          break;
        }
        case "team.update":
          await this.octokit.rest.teams.updateInOrg({
            org: this.org,
            team_slug: action.slug,
            name: action.name,
            description: action.description,
            privacy: action.privacy,
          });
          break;
        case "team.membership.set":
          await this.octokit.rest.teams.addOrUpdateMembershipForUserInOrg({
            org: this.org,
            team_slug: action.slug,
            username: action.username,
            role: action.role,
          });
          break;
        case "repo.create":
          if (action.template && !action.template.startsWith("local:")) {
            const [templateOwner, templateRepo] = action.template.split("/");
            if (!templateOwner || !templateRepo) {
              throw new Error(`Invalid template "${action.template}" for repo "${action.name}"`);
            }
            await this.octokit.rest.repos.createUsingTemplate({
              template_owner: templateOwner,
              template_repo: templateRepo,
              owner: this.org,
              name: action.name,
              description: action.description,
              private: action.visibility === "private",
            });
            await this.octokit.rest.repos.update({
              owner: this.org,
              repo: action.name,
              has_issues: action.has_issues,
              has_wiki: action.has_wiki,
              has_projects: action.has_projects,
              delete_branch_on_merge: action.delete_branch_on_merge,
            });
          } else {
            await this.octokit.rest.repos.createInOrg({
              org: this.org,
              name: action.name,
              description: action.description,
              private: action.visibility === "private",
              has_issues: action.has_issues,
              has_wiki: action.has_wiki,
              has_projects: action.has_projects,
              delete_branch_on_merge: action.delete_branch_on_merge,
              auto_init: true,
            });
            if (action.template?.startsWith("local:")) {
              const localName = action.template.slice("local:".length);
              const templateDir = path.join(this.rootDir, "templates", localName);
              for (const relPath of listFilesRecursive(templateDir)) {
                const content = fs.readFileSync(path.join(templateDir, relPath));
                await this.octokit.rest.repos.createOrUpdateFileContents({
                  owner: this.org,
                  repo: action.name,
                  path: relPath.split(path.sep).join("/"),
                  message: `chore: scaffold ${relPath} from templates/${localName}`,
                  content: content.toString("base64"),
                });
              }
            }
          }
          break;
        case "repo.update":
          await this.octokit.rest.repos.update({
            owner: this.org,
            repo: action.name,
            ...action.patch,
          });
          break;
        case "repo.topics.set":
          await this.octokit.rest.repos.replaceAllTopics({
            owner: this.org,
            repo: action.name,
            names: action.topics,
          });
          break;
        case "repo.label.create":
          await this.octokit.rest.issues.createLabel({
            owner: this.org,
            repo: action.name,
            name: action.label.name,
            color: action.label.color,
            ...(action.label.description ? { description: action.label.description } : {}),
          });
          break;
        case "team.repo.set":
          await this.octokit.rest.teams.addOrUpdateRepoPermissionsInOrg({
            org: this.org,
            team_slug: action.team,
            owner: this.org,
            repo: action.repo,
            permission: action.role,
          });
          break;
        case "team.repo.revoke":
          await this.octokit.rest.teams.removeRepoInOrg({
            org: this.org,
            team_slug: action.team,
            owner: this.org,
            repo: action.repo,
          });
          break;
        case "user.repo.set":
          await this.octokit.rest.repos.addCollaborator({
            owner: this.org,
            repo: action.repo,
            username: action.username,
            permission: action.role,
          });
          break;
        case "user.repo.revoke":
          await this.octokit.rest.repos.removeCollaborator({
            owner: this.org,
            repo: action.repo,
            username: action.username,
          });
          break;
      }
    }
  }
}
