import { describe, expect, it } from "vitest";

import { cleanEmailBody, emailNoteText, senderName, validateInbound } from "./inbound-rules";

describe("cleanEmailBody", () => {
  it("drops the quoted reply chain", () => {
    const body =
      "Sounds good, ship Friday.\n\nOn Mon, Dec 1, 2026 at 9:00 AM Adam <adam@x.com> wrote:\n> old stuff\n> more";
    expect(cleanEmailBody(body)).toBe("Sounds good, ship Friday.");
  });

  it("drops signatures and phone footers", () => {
    expect(cleanEmailBody("Order 123 is late.\n--\nAdam\nCEO")).toBe("Order 123 is late.");
    expect(cleanEmailBody("Call me\n\nSent from my iPhone")).toBe("Call me");
  });

  it("keeps a forwarded email's content", () => {
    const body =
      "FYI\n\n---------- Forwarded message ---------\nFrom: Store <a@b.com>\nSubject: Order #GMR82998\n\nYour order shipped.";
    const cleaned = cleanEmailBody(body);
    expect(cleaned).toContain("Your order shipped.");
    expect(cleaned).toContain("#GMR82998");
  });

  it("strips tracking link leftovers and extra blank lines", () => {
    expect(cleanEmailBody("Click here<https://t.co/abc>\n\n\n\nThanks")).toBe(
      "Click here\n\nThanks",
    );
  });
});

describe("senderName", () => {
  it("reads the display name", () => {
    expect(senderName('"Adam Smith" <adam@gimme.com>')).toBe("Adam Smith");
    expect(senderName("adam@gimme.com")).toBe("adam@gimme.com");
  });
});

describe("validateInbound", () => {
  it("requires an id and some content, and only keeps Gmail links", () => {
    expect(validateInbound({ subject: "x" })).toBeNull();
    expect(validateInbound({ id: "1" })).toBeNull();
    const ok = validateInbound({ id: "1", subject: "Hi", text: "", link: "https://evil.com" });
    expect(ok?.link).toBeNull();
    expect(
      validateInbound({ id: "1", subject: "Hi", link: "https://mail.google.com/mail/u/0/#all/1" })
        ?.link,
    ).toContain("mail.google.com");
  });
});

describe("emailNoteText", () => {
  it("builds a readable note", () => {
    const text = emailNoteText({
      id: "1",
      from: "Adam <adam@gimme.com>",
      subject: "Sale section",
      text: "Use 20% off tees.\n\nOn Mon Adam wrote:\n> hi",
      date: null,
      link: "https://mail.google.com/mail/u/0/#all/abc",
    });
    expect(text).toBe(
      "✉ Sale section — from Adam\n\nUse 20% off tees.\n\nOpen in Gmail: https://mail.google.com/mail/u/0/#all/abc",
    );
  });
});
