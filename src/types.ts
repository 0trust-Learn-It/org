export type RepoRole = "pull" | "triage" | "push" | "maintain" | "admin";

export interface LabelSpec {
  name: string;
  color: string;
  description?: string;
}

export interface OrgConfig {
  organization: string;
  broker_app: {
    name: string;
    app_id_secret: string;
    private_key_secret: string;
  };
  defaults: {
    team_privacy: "closed" | "secret";
    repo_visibility: "public" | "private";
    allow_auto_merge?: boolean;
    delete_branch_on_merge: boolean;
    default_branch: string;
    default_labels?: LabelSpec[];
  };
}

export interface TeamConfig {
  slug: string;
  name: string;
  description?: string;
  privacy: "closed" | "secret";
  parent_team_slug?: string;
  maintainers: string[];
  members: string[];
  repositories: Record<string, RepoRole>;
}

export interface RepoConfig {
  name: string;
  description?: string;
  visibility: "public" | "private";
  template?: string;
  has_issues?: boolean;
  has_wiki?: boolean;
  has_projects?: boolean;
  delete_branch_on_merge?: boolean;
  topics?: string[];
  teams?: Record<string, RepoRole>;
  archived?: boolean;
}

export interface AccessGrantConfig {
  id: string;
  repository: string;
  principal_type: "team" | "user";
  principal: string;
  role: RepoRole;
  reason: string;
  expires_at: string;
}

export interface BotProfileConfig {
  name: string;
  description?: string;
  require_main_ref: boolean;
  allowed_caller_repos: string[];
  allowed_target_repos: string[];
  permissions: Record<string, "read" | "write">;
}

export interface FullConfig {
  org: OrgConfig;
  teams: TeamConfig[];
  repos: RepoConfig[];
  accessGrants: AccessGrantConfig[];
  bots: BotProfileConfig[];
}

export interface ActualTeamState {
  slug: string;
  name: string;
  description: string;
  privacy: "closed" | "secret";
  memberships: Record<string, "maintainer" | "member">;
  repositories: Record<string, RepoRole>;
}

export interface ActualRepoState {
  name: string;
  description: string;
  visibility: "public" | "private";
  has_issues: boolean;
  has_wiki: boolean;
  has_projects: boolean;
  delete_branch_on_merge: boolean;
  topics: string[];
  archived: boolean;
  labels: string[];
  collaborators: Record<string, RepoRole>;
  teams: Record<string, RepoRole>;
}

export interface ActualState {
  teams: Record<string, ActualTeamState>;
  repos: Record<string, ActualRepoState>;
}

export type PlanAction =
  | {
      kind: "team.create";
      slug: string;
      name: string;
      description: string;
      privacy: "closed" | "secret";
      parent_team_slug?: string;
    }
  | {
      kind: "team.update";
      slug: string;
      name: string;
      description: string;
      privacy: "closed" | "secret";
    }
  | {
      kind: "team.membership.set";
      slug: string;
      username: string;
      role: "maintainer" | "member";
    }
  | {
      kind: "repo.create";
      name: string;
      description: string;
      visibility: "public" | "private";
      template?: string;
      has_issues: boolean;
      has_wiki: boolean;
      has_projects: boolean;
      delete_branch_on_merge: boolean;
    }
  | {
      kind: "repo.update";
      name: string;
      patch: Partial<{
        description: string;
        has_issues: boolean;
        has_wiki: boolean;
        has_projects: boolean;
        delete_branch_on_merge: boolean;
        archived: boolean;
        private: boolean;
      }>;
    }
  | {
      kind: "repo.topics.set";
      name: string;
      topics: string[];
    }
  | {
      kind: "repo.label.create";
      name: string;
      label: LabelSpec;
    }
  | {
      kind: "team.repo.set";
      team: string;
      repo: string;
      role: RepoRole;
    }
  | {
      kind: "team.repo.revoke";
      team: string;
      repo: string;
      reason: string;
    }
  | {
      kind: "user.repo.set";
      username: string;
      repo: string;
      role: RepoRole;
    }
  | {
      kind: "user.repo.revoke";
      username: string;
      repo: string;
      reason: string;
    };
