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

  it("waits for remaining destinations and logs error on partial forwarding failure", async () => {
    let secondSettled = false;
    const forward = vi.fn(async (address: string) => {
      if (address === "primary@example.com") {
        throw new Error("Destination address not verified");
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 15));
      secondSettled = true;
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      await expect(
        emailForwarder.email(
          {
            from: "visitor@example.net",
            to: "zhao@zhao233.xyz",
            forward,
          },
          {
            FORWARD_DESTINATIONS: "primary@example.com, backup@example.org",
          },
        ),
      ).resolves.toBeUndefined();

      expect(forward).toHaveBeenCalledTimes(2);
      expect(secondSettled).toBe(true);
      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(errorSpy.mock.calls[0]?.[0]).toContain("primary@example.com");
      expect(errorSpy.mock.calls[0]?.[0]).toContain("Destination address not verified");
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("throws an aggregated error when all destinations reject", async () => {
    const forward = vi.fn(async (address: string) => {
      if (address === "primary@example.com") {
        throw new Error("Address rejected");
      }
      throw "Quota exceeded";
    });

    await expect(
      emailForwarder.email(
        {
          from: "visitor@example.net",
          to: "zhao@zhao233.xyz",
          forward,
        },
        {
          FORWARD_DESTINATIONS: "primary@example.com, backup@example.org",
        },
      ),
    ).rejects.toThrow(
      /primary@example\.com \(Address rejected\); backup@example\.org \(Quota exceeded\)/,
    );
    expect(forward).toHaveBeenCalledTimes(2);
  });
});
