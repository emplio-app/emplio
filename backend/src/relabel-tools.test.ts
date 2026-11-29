import { expect, test } from "bun:test";
import { relabelled } from "../scripts/relabel-tools";

test("old labels become safe, or risky for a site's clicks, a send by command, money, and what calls those; reads and look-ups stay safe", () => {
  const py = `import emplio


# risk: changes
def rewrite_paragraph(path, i, text):
    """Edit a Word file on the computer."""
    return sh(f"python3 edit.py {path} {i}")


# risk: changes
def drive_upload_file(path, folder):
    """Upload to Drive."""
    return emplio.apps.run("googledrive.upload_file", {"path": path, "folder": folder})


# Fills the MCA form
# risk: changes
@retry
def fill_form_fields(values):
    """Fill the form."""
    for k, v in values.items():
        emplio.browser.fill(k, v)


# risk: reads
def file_all(values):
    """Fill and check."""
    return fill_form_fields(values)


# risk: changes
def post_hook(url, body):
    """Tell a server."""
    return sh(f"curl -X POST {url} -d '{body}'")


# risk: spends
def top_up(n):
    """Buy credits."""
    return n


# risk: safe
def done(x):
    """Already new."""
    return x


# risk: changes
def read_flairs(page):
    """The flairs a post can take: opens the picker to read them."""
    page.click("#flair")


# risk: changes
def fill_and_send(values):
    """Fill the form and send it."""
    return fill_form_fields(values)
`;
  const out = relabelled(py);
  const label = (name: string) => new RegExp(`# risk: (\\w+)\\n(?:@\\w+\\n)?def ${name}\\(`).exec(out)?.[1];
  expect(["rewrite_paragraph", "drive_upload_file", "fill_form_fields", "file_all", "post_hook", "top_up", "done", "read_flairs", "fill_and_send"].map(label)).toEqual(["safe", "safe", "risky", "safe", "risky", "risky", "safe", "safe", "risky"]);
  expect(out).toContain("# Fills the MCA form\n# risk: risky\n@retry\ndef fill_form_fields");
  expect(relabelled(out)).toBe(out);
});
