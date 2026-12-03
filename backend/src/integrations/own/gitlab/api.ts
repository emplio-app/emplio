// How Emplio talks to GitLab: gitlab.com, or a business's own GitLab server, with a token or a sign-in's login.
import { AppsError } from "../../types";
import type { Api } from "../openapi";

export const GITLAB_COM = "https://gitlab.com";

// The pasted key: a token alone is for gitlab.com; "https://gitlab.example.com glpat-..." for a GitLab of the business's own.
export function parseKey(key: string): { host: string; token: string } {
  const parts = key.trim().split(/\s+/);
  if (parts.length === 1) return { host: GITLAB_COM, token: parts[0]! };
  const [address, token] = parts;
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(address!) ? address! : `https://${address}`);
  } catch {
    throw new AppsError(`${address} isn't a web address: paste your GitLab's address, a space, then the token`);
  }
  if (parts.length !== 2 || u.protocol !== "https:" || u.username || u.password || u.search)
    throw new AppsError("paste the token alone for gitlab.com, or your GitLab's https:// address, a space, then the token");
  return {
    host: `https://${u.host}${u.pathname.replace(/\/+$/, "")}`,
    token: token!,
  };
}

export const api: Api = {
  name: "GitLab",
  base: GITLAB_COM,
  tokenHelp: "GitLab → your avatar → Edit profile → Access tokens",
  auth: (key) => ({ Authorization: `Bearer ${parseKey(key).token}` }),
  url: (key, _base, path) => `${parseKey(key).host}${path}`,
};
