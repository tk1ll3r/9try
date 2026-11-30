import { describe, expect, it } from "vitest";
import { isPushServiceEndpoint } from "../../supabase/functions/_shared/pushEndpoint";

describe("where a push may go", () => {
  it("accepts the browsers' push services", () => {
    for (const endpoint of [
      "https://fcm.googleapis.com/fcm/send/abc:def", "https://updates.push.services.mozilla.com/wpush/v2/gAAA",
      "https://web.push.apple.com/QGx", "https://api.push.apple.com/3/device/x", "https://wns2-par02p.notify.windows.com/w/?token=x",
    ]) expect(isPushServiceEndpoint(endpoint)).toBe(true);
  });
  it("refuses any other address, plain http, and look-alike hosts", () => {
    for (const endpoint of [
      "http://fcm.googleapis.com/fcm/send/x", "https://169.254.169.254/latest/meta-data", "https://localhost:54321/rest/v1",
      "https://fcm.googleapis.com.evil.test/x", "https://evil.test/fcm.googleapis.com/", "https://push.example/b-phone", "",
    ]) expect(isPushServiceEndpoint(endpoint)).toBe(false);
  });
});
