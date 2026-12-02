import { z } from "zod";
import type { PollTrigger } from "./index";

// What GitLab has no project webhook for; everything else arrives by webhook (own/gitlab/triggers.ts).
// ponytail: one page of each list, 100 rows; a list longer than that may miss new rows
const PROJECT = {
  project: z.string().describe("The project: its path like my-group/my-project, or its number"),
};
const GROUP = {
  group: z.string().describe("The group: its path like my-group, or its number"),
};

const trigger = <T extends z.ZodRawShape>(
  description: string,
  field: string,
  shape: T,
  list: (config: z.infer<z.ZodObject<T>>, run: (action: string, input: unknown) => Promise<any>) => Promise<any[]>,
  id: (row: any) => string = (row) => String(row.id),
): PollTrigger => ({
  description: `${description}.`,
  config: z.object(shape),
  output: [
    {
      name: field,
      type: "object",
      required: true,
      description: `GitLab's ${field}`,
    },
  ],
  every: 5,
  min: 5,
  async poll(config, run) {
    return (await list(config, run)).map((row) => ({
      id: id(row),
      item: { [field]: row },
    }));
  },
});

export const gitlab: Record<string, PollTrigger> = {
  todo_added: trigger("Something new lands on your GitLab to-do list: a mention, an assignment or a review request", "todo", {}, (_c, run) =>
    run("gitlab.list_to_do_items", { state: "pending", per_page: 100 }),
  ),
  issue_assigned_to_me: trigger("An issue is assigned to you, in any project", "issue", {}, (_c, run) =>
    run("gitlab.list_issues_for_currently_authenticated_user", {
      scope: "assigned_to_me",
      state: "opened",
      order_by: "updated_at",
      per_page: 100,
    }),
  ),
  merge_request_assigned_to_me: trigger("A merge request is assigned to you, in any project", "merge_request", {}, (_c, run) =>
    run("gitlab.list_merge_requests", {
      scope: "assigned_to_me",
      state: "opened",
      order_by: "updated_at",
      per_page: 100,
    }),
  ),
  project_created: trigger("A new project appears that you're a member of", "project", {}, (_c, run) =>
    run("gitlab.list_projects", {
      membership: true,
      order_by: "created_at",
      sort: "desc",
      simple: true,
      per_page: 100,
    }),
  ),
  group_project_created: trigger("A new project is added to a group", "project", GROUP, (c, run) =>
    run("gitlab.list_projects_in_group", {
      id: c.group,
      order_by: "created_at",
      sort: "desc",
      include_subgroups: true,
      simple: true,
      per_page: 100,
    }),
  ),
  project_starred: trigger(
    "Someone stars a project",
    "star",
    PROJECT,
    (c, run) =>
      run("gitlab.list_users_who_starred_project", {
        id: c.project,
        per_page: 100,
      }),
    (s) => String(s.user?.id),
  ),
  project_forked: trigger("Someone forks a project", "fork", PROJECT, (c, run) =>
    run("gitlab.list_forks_of_project", {
      id: c.project,
      order_by: "created_at",
      sort: "desc",
      simple: true,
      per_page: 100,
    }),
  ),
  project_member_added: trigger("Someone is added to a project", "member", PROJECT, (c, run) =>
    run("gitlab.list_direct_members_of_project", {
      id: c.project,
      per_page: 100,
    }),
  ),
  group_member_added: trigger("Someone is added to a group", "member", GROUP, (c, run) =>
    run("gitlab.list_direct_members_of_group", {
      id: c.group,
      per_page: 100,
    }),
  ),
};
