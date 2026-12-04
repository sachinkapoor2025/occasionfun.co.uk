import { describe, expect, it } from "vitest";
import { parseSharedSmtpSecret } from "../src/smtp-secret";

const SECRET = {
  hostname: "mail.example.com",
  port: 465,
  username: "mailbox",
  password: "not-a-real-password",
};

describe("shared SMTP secret", () => {
  it("accepts the contact secret shape and maps hostname to the mailer host", () => {
    expect(parseSharedSmtpSecret(JSON.stringify(SECRET))).toEqual({
      host: "mail.example.com",
      port: 465,
      username: "mailbox",
      password: "not-a-real-password",
    });
  });

  it("rejects a marketing-style host field, another port, and a missing password", () => {
    expect(parseSharedSmtpSecret(JSON.stringify({ ...SECRET, hostname: undefined, host: SECRET.hostname }))).toBeNull();
    expect(parseSharedSmtpSecret(JSON.stringify({ ...SECRET, port: 587 }))).toBeNull();
    expect(parseSharedSmtpSecret(JSON.stringify({ ...SECRET, password: "" }))).toBeNull();
    expect(parseSharedSmtpSecret("{")).toBeNull();
  });

  it("does not put the secret text into an error", () => {
    expect(() => parseSharedSmtpSecret("not-json")).not.toThrow();
  });
});
