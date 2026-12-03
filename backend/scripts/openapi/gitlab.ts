// GitLab: what the generator (../openapi-actions.ts) can't tell from the spec. GitLab's OpenAPI 3 description is YAML
// that Bun's parser refuses, so it's turned into JSON first:
//   curl -sL https://gitlab.com/gitlab-org/gitlab/-/raw/master/doc/api/openapi/openapi_v3.yaml | bunx js-yaml > /tmp/gitlab.json
//   bun scripts/openapi-actions.ts gitlab /tmp/gitlab.json
import type { AppConfig } from "../openapi-actions";

// Named from the operation's summary, short the way Composio named its GitLab tools ("Retrieve an issue note" →
// get_issue_note, "List all project issues" → list_project_issues). A summary used twice keeps GitLab's operation id
// on the later one.
const seen = new Set<string>();
const name: AppConfig["name"] = (id, _method, _path, op) => {
  const base = String(op.summary ?? id)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .split("_")
    .filter((w) => w && !["a", "an", "the", "all"].includes(w))
    .map((w) => (w === "retrieve" ? "get" : w))
    .join("_");
  if (seen.has(base)) return `${base}_${id}`;
  seen.add(base);
  return base;
};

// Only a GitLab instance's administrators can call these; on gitlab.com nobody outside GitLab can.
const ADMIN =
  /^\/api\/v4\/(admin|admin_member_roles|application|audit_events|broadcast_messages|databases|deploy_keys$|deploy_tokens$|discover-cert-based-clusters|elasticsearch_indexed_namespaces|experiments|features|geo_nodes|geo_sites|hooks|keys|ldap|license|licenses|member_roles|namespaces\/storage|namespaces\/\{id\}\/storage|offline_exports|offline_imports|organizations|pages\/domains|project_aliases|runner_controllers|service_accounts|sidekiq|usage_data|users\/\{id\}\/custom_attributes)(\/|$)|repository_storage_moves|\/custom_attributes(\/|$)|^\/api\/v4\/runners\/all$/;
// Called by GitLab's own machinery with its own tokens (runners, CI jobs, Geo, Duo, editor and chat plug-ins), never by a person's login.
const MACHINE =
  /^\/api\/v4\/(ai|chat|code_suggestions|container_registry_event|duo_code_review|geo|iam|integrations\/(jira_connect|jira_forge|slack)|job|jobs\/(request|\{id\}($|\/(trace|artifacts|sbom_scans|runtime_environment_key)))|mcp|orbit|rollouts|slack|token_exchange|vscode|feature_flags\/unleash|runners\/(verify|reset_authentication_token|managers|router))(\/|$)/;
// The protocols package managers speak (npm, pip, Maven, NuGet, Conan…): those tools call them, a person uses the
// Packages actions (list_all_project_packages and friends) instead.
const PACKAGE_PROTOCOL =
  /\/packages\/(npm|nuget|pypi|maven|conan|debian|composer|helm|rubygems|cargo|rpm|terraform|go|generic|ml_models)(\/|$)|^\/api\/v4\/group\/|\/-\/packages\//;

export default {
  spec: "https://gitlab.com/gitlab-org/gitlab/-/raw/master/doc/api/openapi/openapi_v3.yaml",
  out: "src/integrations/own/gitlab/actions.json",
  name,
  // CI/CD variable values, trigger tokens and secure files: shown only when the person needs them
  secrets: [
    "list_project_variables",
    "get_single_variable",
    "list_group_variables",
    "get_details_of_group_variable",
    "list_project_trigger_tokens",
    "get_trigger_token_details",
    "get_pipeline_schedule",
    "get_variable_for_pipeline_schedule",
    "list_pipeline_variables",
    "download_secure_file",
  ],
  // POSTs that only look things up
  reads: ["get_contents_of_multiple_files_in_single_request", "render_markdown_content", "validate_ci_cd_configuration", "execute_glql_query", "searches_runs_candidates_within_project", "search_experiments"],
  skip: (method, path) =>
    // a runner taking itself off with its own token
    method === "DELETE" && path === "/api/v4/runners"
      ? "called by a runner with its own token, not a person's login"
      : ADMIN.test(path)
        ? "only a GitLab instance's administrators can call it"
        : MACHINE.test(path)
          ? "called by GitLab's runners, CI jobs or add-ons with their own tokens, not a person's login"
          : PACKAGE_PROTOCOL.test(path)
            ? "a package manager's protocol (npm, pip, NuGet…); the Packages actions cover it for people"
            : undefined,
} satisfies AppConfig;
