// Stands in for Emplio Cloud's client parts (cloud/frontend/client.tsx) in a copy without the private cloud/ folder:
// no billing, no analytics. Emplio is never paused.
export const Analytics = () => null;
export const track = (_event: string, _props?: Record<string, unknown>) => {};
export const SeePlans = (_: { size?: "sm" | "default"; onOpen?: () => void; label?: string }) => null;
export const CreditMeter = () => null;
export const billingRow = (_role: string | undefined): { label: string; href: string } | null => null;
export const useCreditStatus = () => ({ data: undefined as { paused: boolean; usedPct: number } | undefined });
// where a new business goes once it's set up, instead of its chat; null for the chat
export const afterWelcome = async (_country: string, _chat: string): Promise<string | null> => null;
export const DangerZone = () => null;
export const FREE_CREDITS = 0;
export const SAMPLE_JOB = null as { about: string; text: string; files: string[] } | null;
export const pausedNote = (message: string) => message;
