import { describe, expect, it, vi } from "vitest";
import emailForwarder, { parseForwardDestinations } from "../../email-forwarder/src/index";

describe("email-forwarder", () => {
  it("parses comma, semicolon, and newline separated destinations while deduplicating", () => {
    expect(
      parseForwardDestinations(" primary@example.com , backup@example.org;\nPRIMARY@example.com\n"),
    ).toEqual(["primary@example.com", "backup@example.org"]);
  });

  it("throws a clear error when FORWARD_DESTINATIONS is missing or blank", () => {
    expect(() => parseForwardDestinations(undefined)).toThrow(/FORWARD_DESTINATIONS/);
    expect(() => parseForwardDestinations(" , ; \n ")).toThrow(/FORWARD_DESTINATIONS/);
  });

  it("rejects malformed destination email addresses", () => {
    expect(() => parseForwardDestinations("primary@example.com,not-an-email")).toThrow(
      /Invalid destination email/,
    );
  });

  it("forwards incoming messages to every configured destination", async () => {
    const forward = vi.fn(async () => {});
    await emailForwarder.email(
      {
        from: "visitor@example.net",
        to: "zhao@zhao233.xyz",
        forward,
      },
      {
        FORWARD_DESTINATIONS: "primary@example.com, backup@example.org",
      },
    );

    expect(forward).toHaveBeenCalledTimes(2);
    expect(forward).toHaveBeenNthCalledWith(1, "primary@example.com");
    expect(forward).toHaveBeenNthCalledWith(2, "backup@example.org");
  });
});
