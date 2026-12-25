const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const time = (h: string, m: string) => new Date(2000, 0, 1, +h, +m).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

// A schedule in plain words for the common shapes; the rest just "On a schedule".
// ponytail: five cron shapes cover what Emplio writes; a cron library if owners see "On a schedule" often
export function everyWords(cron: string) {
  const [m, h, dom, mon, dow] = cron.trim().split(/\s+/);
  if (!m || !h || !/^\d+$/.test(m) || !/^\d+$/.test(h)) return "On a schedule";
  const at = time(h, m);
  if (/^\d+$/.test(dom!) && /^\d+$/.test(mon!) && dow === "*")
    return `Every year on ${new Date(2000, +mon! - 1, +dom!).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;
  if (/^\d+$/.test(dom!) && /^\d+(,\d+){3}$/.test(mon!) && dow === "*") return `Every quarter on day ${dom}`;
  if (mon !== "*") return "On a schedule";
  if (dom === "*" && dow === "*") return `Every day at ${at}`;
  if (dom === "*" && dow === "1-5") return `Weekdays at ${at}`;
  if (dom === "*" && /^[0-6]$/.test(dow!)) return `Every ${DAYS[+dow!]} at ${at}`;
  if (/^\d+$/.test(dom!) && dow === "*") return `Monthly on day ${dom} at ${at}`;
  return "On a schedule";
}
