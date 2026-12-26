// emplio.app/download/mac (or /mac-older for macOS 11 and 12, /linux or /windows): an Emplio desktop app. The browser stays on our own site and the file downloads at
// once: the backend answers with a short-lived link to the file, and the browser fetches it from there.
const API = process.env.API_INTERNAL_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export async function GET(_req: Request, { params }: { params: Promise<{ platform: string }> }) {
  const { platform } = await params;
  const answer = await fetch(`${API}/download/${encodeURIComponent(platform)}`, { redirect: "manual", cache: "no-store" }).catch(() => null);
  const link = answer?.headers.get("location");
  if (!link) return new Response("This app is not available yet. Please try again soon.", { status: 503 });
  return new Response(null, { status: 302, headers: { location: link, "cache-control": "no-store" } });
}
