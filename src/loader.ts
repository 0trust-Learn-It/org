import fs from "node:fs";
import path from "node:path";
import AjvModule, { type Ajv as AjvInstance, type ValidateFunction } from "ajv";
import addFormatsModule from "ajv-formats";
import { parse as parseYaml } from "yaml";
import type {
  AccessGrantConfig,
  BotProfileConfig,
  FullConfig,
  OrgConfig,
  RepoConfig,
  TeamConfig,
} from "./types.js";

const AjvConstructor = AjvModule.default;
const addFormats = addFormatsModule.default;

function createAjv(): AjvInstance {
  const ajv = new AjvConstructor({ allErrors: true, strict: false });
  addFormats(ajv);
  return ajv;
}

function loadValidator(ajv: AjvInstance, schemasDir: string, filename: string): ValidateFunction {
  const raw = fs.readFileSync(path.join(schemasDir, filename), "utf8");
  return ajv.compile(JSON.parse(raw));
}

function readYamlFile<T>(filePath: string, validate: ValidateFunction): T {
  const raw = fs.readFileSync(filePath, "utf8");
  const data = parseYaml(raw);
  if (!validate(data)) {
    const details = (validate.errors ?? [])
      .map((err) => `${err.instancePath || "/"} ${err.message ?? "invalid"}`)
      .join("; ");
    throw new Error(`Schema validation failed for ${filePath}: ${details}`);
  }
  return data as T;
}

function listYamlFiles(dirPath: string): string[] {
  if (!fs.existsSync(dirPath)) return [];
  return fs
    .readdirSync(dirPath)
    .filter((entry) => entry.endsWith(".yaml") || entry.endsWith(".yml"))
    .sort()
    .map((entry) => path.join(dirPath, entry));
}

function assertFilenameMatches(filePath: string, expectedStem: string): void {
  const stem = path.basename(filePath).replace(/\.ya?ml$/, "");
  if (stem !== expectedStem) {
    throw new Error(`Filename mismatch in ${filePath}: expected "${expectedStem}.yaml"`);
  }
}

export function loadConfig(rootDir = process.cwd()): FullConfig {
  const configDir = path.join(rootDir, "config");
  const schemasDir = path.join(rootDir, "schemas");
  const ajv = createAjv();

  const validateOrg = loadValidator(ajv, schemasDir, "org.schema.json");
  const validateTeam = loadValidator(ajv, schemasDir, "team.schema.json");
  const validateRepo = loadValidator(ajv, schemasDir, "repo.schema.json");
  const validateGrant = loadValidator(ajv, schemasDir, "access-grant.schema.json");
  const validateBot = loadValidator(ajv, schemasDir, "bot.schema.json");

  const org = readYamlFile<OrgConfig>(path.join(configDir, "org.yaml"), validateOrg);

  const teams = listYamlFiles(path.join(configDir, "teams")).map((filePath) => {
    const team = readYamlFile<TeamConfig>(filePath, validateTeam);
    assertFilenameMatches(filePath, team.slug);
    const overlap = team.maintainers.filter((user) => team.members.includes(user));
    if (overlap.length > 0) {
      throw new Error(
        `Team "${team.slug}" lists users in both maintainers and members: ${overlap.join(", ")}`
      );
    }
    return team;
  });

  const repos = listYamlFiles(path.join(configDir, "repos")).map((filePath) => {
    const repo = readYamlFile<RepoConfig>(filePath, validateRepo);
    assertFilenameMatches(filePath, repo.name);
    if (repo.template && !repo.template.startsWith("local:")) {
      const owner = repo.template.split("/")[0];
      if (owner !== org.organization) {
        throw new Error(
          `Repo "${repo.name}" template "${repo.template}" must be local: or owned by "${org.organization}".`
        );
      }
    }
    if (repo.template?.startsWith("local:")) {
      const localName = repo.template.slice("local:".length);
      const templateDir = path.join(rootDir, "templates", localName);
      if (!fs.existsSync(templateDir)) {
        throw new Error(`Repo "${repo.name}" references missing local template "${templateDir}"`);
      }
    }
    return repo;
  });

  const accessGrants = listYamlFiles(path.join(configDir, "access-grants")).map((filePath) => {
    const grant = readYamlFile<AccessGrantConfig>(filePath, validateGrant);
    assertFilenameMatches(filePath, grant.id);
    return grant;
  });

  const controlPlaneRepo = `${org.organization}/org`;
  const bots = listYamlFiles(path.join(configDir, "bots")).map((filePath) => {
    const bot = readYamlFile<BotProfileConfig>(filePath, validateBot);
    assertFilenameMatches(filePath, bot.name);

    const isPrivileged =
      bot.permissions.administration === "write" || bot.permissions.members === "write";
    if (isPrivileged) {
      if (!bot.require_main_ref) {
        throw new Error(
          `Privileged bot profile "${bot.name}" must set "require_main_ref: true".`
        );
      }
      const unauthorizedCallers = bot.allowed_caller_repos.filter(
        (repo) => repo !== controlPlaneRepo
      );
      if (unauthorizedCallers.length > 0) {
        throw new Error(
          `Privileged bot profile "${bot.name}" may only be called from "${controlPlaneRepo}", found: ${unauthorizedCallers.join(", ")}`
        );
      }
    }
    return bot;
  });

  // Detect conflicting standing team->repo roles declared in both teams/*.yaml and repos/*.yaml
  const seenRoles = new Map<string, { role: string; source: string }>();
  for (const team of teams) {
    for (const [repoName, role] of Object.entries(team.repositories)) {
      seenRoles.set(`${team.slug}:${repoName}`, { role, source: `teams/${team.slug}.yaml` });
    }
  }
  for (const repo of repos) {
    for (const [teamSlug, role] of Object.entries(repo.teams ?? {})) {
      const key = `${teamSlug}:${repo.name}`;
      const existing = seenRoles.get(key);
      if (existing && existing.role !== role) {
        throw new Error(
          `Conflicting role for team "${teamSlug}" on repo "${repo.name}": ` +
            `${existing.source} says "${existing.role}", repos/${repo.name}.yaml says "${role}"`
        );
      }
    }
  }

  return { org, teams, repos, accessGrants, bots };
}
