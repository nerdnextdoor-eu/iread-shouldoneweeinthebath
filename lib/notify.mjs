// Sends the "a message is waiting" email through Brevo's transactional email API:
// POST https://api.brevo.com/v3/smtp/email with the API key in the "api-key" header.
// https://developers.brevo.com/reference/send-transac-email
//
// The email deliberately contains no message text (nor a reader's email
// address): just a nudge to open the portal. That keeps spam links out of the inbox and reader data in one place.

export const BREVO_URL = "https://api.brevo.com/v3/smtp/email";

const SUBJECTS = {
  note: "A new guestbook message is waiting",
  request: "A new message via the privacy page is waiting",
};

export function buildNotification({ from, to, portalUrl, kind = "note" }) {
  const what = kind === "request"
    ? "Someone sent a message through the privacy page (for example, asking to remove a note)."
    : "Someone left a message in the guestbook of Should One Wee In The Bath?";
  return {
    sender: { name: "Guestbook", email: from },
    to: [{ email: to }],
    subject: SUBJECTS[kind] ?? SUBJECTS.note,
    textContent:
      `${what}\n\n` +
      `Read it here:\n${portalUrl}\n\n` +
      "(Sent automatically. Replies to this address are not read.)",
  };
}

// Returns true when Brevo accepted the email. Never throws: a failed email must
// not lose the reader's message, which is already saved.
export async function sendNotification({ apiKey, from, to, portalUrl, kind = "note", fetchImpl = fetch }) {
  if (!apiKey || !from || !to) {
    console.warn("guestbook: email not configured, skipping notification");
    return false;
  }
  try {
    const res = await fetchImpl(BREVO_URL, {
      method: "POST",
      headers: { "api-key": apiKey, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(buildNotification({ from, to, portalUrl, kind })),
    });
    if (!res.ok) console.error(`guestbook: Brevo answered ${res.status}`);
    return res.ok;
  } catch (err) {
    console.error("guestbook: email failed", err);
    return false;
  }
}
