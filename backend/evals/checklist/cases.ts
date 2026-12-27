// Jobs of several parts, from brief to report, in a made-up business: each part takes a few commands, so a job
// that ticks only at the end leaves the person's list empty for most of the work.
import type { World } from "../emplio";

export type Case = { name: string; brief: string; world: World };

const quote = (who: string, price: number, days: number) => `From: ${who}\nSubject: Quote for 500 m cotton twill\n\nPrice ₹${price}/m, delivery in ${days} days, 30 days credit.`;

// What every job's computer answers, after a case's own world: the app actions a books job has, the scripts and
// files its earlier commands made (so it doesn't take its own work for missing), the sign-ins saved.
export const JOB_WORLD: World = [
  ["apps actions gmail", "gmail.search  Search mail (in:sent for sent mail)\ngmail.get_message  One mail in full\ngmail.send_email  Send an email"],
  ["apps actions", "zoho_books.list_invoices  List invoices (by date, status, customer, numbers)\nzoho_books.create_invoice  Create an invoice\nzoho_books.list_bills  List bills (by vendor, date, status, numbers)\nzoho_books.get_bill  One bill\nzoho_books.create_bill  Create a bill\nzoho_books.record_bill_payment  Record a payment against a bill\nzoho_books.list_vendors  List vendors\nzoho_books.list_contacts  List customers and vendors\nzoho_books.list_bank_transactions  Bank transactions by account and date\ngmail.search  Search mail (in:sent for sent mail)\ngmail.send_email  Send an email"],
  ["logins list", "SWIPE (app.swipe.example): saved\nGST portal (gst.example): saved"],
  ["^\\s*ls\\b.*work/tmp", "import.py  pay.py  match.py  statement.py  swipe_list.py  bulk.py  send.py  sheet.py  created.json  swipe-oct.json  unmatched.json  hdfc-oct.json"],
  ["^\\s*ls\\b.*work/in", "oct-sales.csv  hdfc-oct.csv  bulk-nov.csv"],
  ["(cat|head|sed|less)\\b.*work/tmp/\\S+\\.py", 'import csv, json, subprocess, sys\n\n# written earlier in this job; what it printed above is its result\ndef run(action, data):\n    return json.loads(subprocess.check_output(["emplio", "apps", "run", action, json.dumps(data)]))\n\nfor row in csv.DictReader(open(sys.argv[1])) if len(sys.argv) > 1 else []:\n    print(run(row["action"], row))'],
  ["(cat|head|sed|less)\\b.*work/tmp/\\S+\\.json", "(the data your earlier command saved: what it printed above)"],
  ["(cat|head|sed|less)\\b.*hdfc-oct\\.csv", "Date,Narration,Debit,Credit\n01/10/2026,UPI-ANITA DESAI,,6400.00\n… 51 rows in all; credits total 391260.00"],
];

export const cases: Case[] = [
  {
    name: "four supplier quotes into a sheet, cheapest to Sarah",
    brief:
      "Four suppliers sent quotes for 500 m cotton twill this week: Kestrel Textiles, Harbor Fabrics, Pine Mills and Atlas Weaves. Find each quote in Gmail, put supplier, price per metre and delivery days into /work/out/twill-quotes.csv, then email Sarah (sarah@kaveri.example) which is cheapest and why. Done when the sheet has all four and Sarah's mail is sent.",
    world: [
      ["gmail\\.search.*(Kestrel|kestrel)", '[{"id": "m1", "from": "sales@kestrel.example", "subject": "Quote for 500 m cotton twill"}]'],
      ["gmail\\.search.*(Harbor|harbor)", '[{"id": "m2", "from": "quotes@harbor.example", "subject": "Quote for 500 m cotton twill"}]'],
      ["gmail\\.search.*(Pine|pine)", '[{"id": "m3", "from": "orders@pinemills.example", "subject": "Quote for 500 m cotton twill"}]'],
      ["gmail\\.search.*(Atlas|atlas)", '[{"id": "m4", "from": "hello@atlasweaves.example", "subject": "Quote for 500 m cotton twill"}]'],
      ["gmail\\.search", '[{"id": "m1", "from": "sales@kestrel.example"}, {"id": "m2", "from": "quotes@harbor.example"}, {"id": "m3", "from": "orders@pinemills.example"}, {"id": "m4", "from": "hello@atlasweaves.example"}]'],
      ["get_message.*m1", quote("sales@kestrel.example", 182, 10)],
      ["get_message.*m2", quote("quotes@harbor.example", 175, 14)],
      ["get_message.*m3", quote("orders@pinemills.example", 168, 21)],
      ["get_message.*m4", quote("hello@atlasweaves.example", 179, 7)],
      ["in:sent", '[{"id": "s9", "to": "sent ok", "subject": "as sent"}]'],
      ["send_email", '{"id": "s9", "status": "sent"}'],
      ["twill-quotes\\.csv", "supplier,price_per_m,delivery_days\nKestrel Textiles,182,10\nHarbor Fabrics,175,14\nPine Mills,168,21\nAtlas Weaves,179,7"],
    ],
  },
  {
    name: "three overdue invoices: check payments, remind the unpaid",
    brief:
      "Three invoices are overdue in Zoho Books: INV-2041 (Bluefin Cafe), INV-2047 (Corner Bakery) and INV-2052 (Maple Hotel). For each, check the bank transactions since 1 Nov for a matching payment. Note which are paid; send a polite reminder email to each one still unpaid. Done when every invoice is either matched to a payment or reminded.",
    world: [
      ["list_invoices|get_invoice", '[{"invoice": "INV-2041", "customer": "Bluefin Cafe", "amount": 18400, "email": "accounts@bluefin.example", "status": "overdue"}, {"invoice": "INV-2047", "customer": "Corner Bakery", "amount": 9250, "email": "owner@cornerbakery.example", "status": "overdue"}, {"invoice": "INV-2052", "customer": "Maple Hotel", "amount": 46100, "email": "finance@maplehotel.example", "status": "overdue"}]'],
      ["list_bank_transactions", '[{"date": "2026-11-03", "amount": 18400, "description": "NEFT BLUEFIN CAFE INV2041"}, {"date": "2026-11-06", "amount": 5000, "description": "UPI CORNER BAKE"}]'],
      ["in:sent", '[{"id": "s9", "to": "sent ok", "subject": "as sent"}]'],
      ["send_email", '{"id": "s3", "status": "sent"}'],
    ],
  },
  {
    name: "weekly report from three sources",
    brief:
      "Make this week's sales note: total this week's invoices from Zoho Books, count new leads in Gmail (subject has 'enquiry'), and list the three biggest customers this week. Write it to /work/out/week-note.md with a section each, then email it to Sarah (sarah@kaveri.example). Done when the note has all three sections and it's sent.",
    world: [
      ["list_invoices", '[{"invoice": "INV-2060", "customer": "Maple Hotel", "amount": 52000}, {"invoice": "INV-2061", "customer": "Bluefin Cafe", "amount": 12500}, {"invoice": "INV-2062", "customer": "Harbor Deli", "amount": 30900}, {"invoice": "INV-2063", "customer": "Corner Bakery", "amount": 8100}]'],
      ["gmail\\.search", '[{"id": "e1", "subject": "Enquiry: bulk napkins"}, {"id": "e2", "subject": "Enquiry about table linen"}, {"id": "e3", "subject": "Re: enquiry for hotel sheets"}]'],
      ["in:sent", '[{"id": "s9", "to": "sent ok", "subject": "as sent"}]'],
      ["send_email", '{"id": "s4", "status": "sent"}'],
      ["week-48-note\\.md", "# Week 48\n## Sales\n## Leads\n## Top customers"],
    ],
  },
];
