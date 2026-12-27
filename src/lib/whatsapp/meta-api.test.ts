import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  INTERACTIVE_LIMITS,
  sendInteractiveButtons,
  sendInteractiveList,
  buildTemplateComponents,
  sendTemplateMessage,
  uploadMedia,
  getSubscribedApps,
} from "./meta-api";

// All assertions in this file run BEFORE the network call. We stub fetch
// to a never-resolving mock so a test that accidentally falls through to
// the request body would hang (and fail) rather than silently hit
// graph.facebook.com.
const neverFetch = () =>
  new Promise<Response>(() => {
    /* intentionally never resolves */
  });

const BASE_ARGS = {
  phoneNumberId: "test-phone",
  accessToken: "test-token",
  to: "1234567890",
  bodyText: "Body text",
} as const;

describe("sendInteractiveButtons — validation", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(neverFetch));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("rejects an empty buttons array", async () => {
    await expect(
      sendInteractiveButtons({ ...BASE_ARGS, buttons: [] }),
    ).rejects.toThrow(/1-3 buttons/);
  });

  it(`rejects more than ${INTERACTIVE_LIMITS.maxButtons} buttons (Meta cap)`, async () => {
    await expect(
      sendInteractiveButtons({
        ...BASE_ARGS,
        buttons: [
          { id: "a", title: "A" },
          { id: "b", title: "B" },
          { id: "c", title: "C" },
          { id: "d", title: "D" },
        ],
      }),
    ).rejects.toThrow(/1-3 buttons/);
  });

  it("rejects a button title longer than 20 chars (Meta cap)", async () => {
    await expect(
      sendInteractiveButtons({
        ...BASE_ARGS,
        buttons: [
          { id: "a", title: "x".repeat(INTERACTIVE_LIMITS.buttonTitleMaxLength + 1) },
        ],
      }),
    ).rejects.toThrow(/exceeds 20 chars/);
  });

  it("rejects a button missing its id", async () => {
    await expect(
      sendInteractiveButtons({
        ...BASE_ARGS,
        buttons: [{ id: "", title: "Choose me" }],
      }),
    ).rejects.toThrow(/missing id/);
  });

  it("rejects an empty body text", async () => {
    await expect(
      sendInteractiveButtons({
        ...BASE_ARGS,
        bodyText: "",
        buttons: [{ id: "a", title: "A" }],
      }),
    ).rejects.toThrow(/requires bodyText/);
  });

  it("rejects a header text over the limit", async () => {
    await expect(
      sendInteractiveButtons({
        ...BASE_ARGS,
        headerText: "x".repeat(INTERACTIVE_LIMITS.headerTextMaxLength + 1),
        buttons: [{ id: "a", title: "A" }],
      }),
    ).rejects.toThrow(/headerText exceeds/);
  });

  it("sends the right payload shape when all inputs are valid", async () => {
    let captured: { url: string; body: unknown; method: string } | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        captured = {
          url,
          method: init.method ?? "GET",
          body: JSON.parse(String(init.body)),
        };
        return new Response(
          JSON.stringify({ messages: [{ id: "wamid.PASS" }] }),
          { status: 200 },
        );
      }),
    );

    const result = await sendInteractiveButtons({
      ...BASE_ARGS,
      headerText: "Hello",
      footerText: "Tap one",
      buttons: [
        { id: "yes", title: "Yes" },
        { id: "no", title: "No" },
      ],
    });

    expect(result).toEqual({ messageId: "wamid.PASS" });
    expect(captured).not.toBeNull();
    expect(captured!.method).toBe("POST");
    expect(captured!.url).toContain("test-phone/messages");
    expect(captured!.body).toMatchObject({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "1234567890",
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: "Body text" },
        header: { type: "text", text: "Hello" },
        footer: { text: "Tap one" },
        action: {
          buttons: [
            { type: "reply", reply: { id: "yes", title: "Yes" } },
            { type: "reply", reply: { id: "no", title: "No" } },
          ],
        },
      },
    });
  });
});

describe("sendInteractiveList — validation", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(neverFetch));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const ROW = { id: "r1", title: "Row 1" };

  it("rejects zero sections", async () => {
    await expect(
      sendInteractiveList({
        ...BASE_ARGS,
        buttonLabel: "Open",
        sections: [],
      }),
    ).rejects.toThrow(/1-10 sections/);
  });

  it(`rejects more than ${INTERACTIVE_LIMITS.maxListRowsTotal} rows total across sections (Meta cap)`, async () => {
    const rows = Array.from({ length: 11 }, (_, i) => ({
      id: `r${i}`,
      title: `Row ${i}`,
    }));
    await expect(
      sendInteractiveList({
        ...BASE_ARGS,
        buttonLabel: "Open",
        sections: [{ rows }],
      }),
    ).rejects.toThrow(/1-10 rows total/);
  });

  it("rejects a row title longer than 24 chars (Meta cap)", async () => {
    await expect(
      sendInteractiveList({
        ...BASE_ARGS,
        buttonLabel: "Open",
        sections: [
          {
            rows: [
              {
                id: "r1",
                title: "x".repeat(INTERACTIVE_LIMITS.listRowTitleMaxLength + 1),
              },
            ],
          },
        ],
      }),
    ).rejects.toThrow(/exceeds 24 chars/);
  });

  it("rejects duplicate row ids across sections", async () => {
    await expect(
      sendInteractiveList({
        ...BASE_ARGS,
        buttonLabel: "Open",
        sections: [
          { rows: [{ id: "dupe", title: "First" }] },
          { rows: [{ id: "dupe", title: "Second" }] },
        ],
      }),
    ).rejects.toThrow(/duplicate row id/);
  });

  it("rejects an empty buttonLabel", async () => {
    await expect(
      sendInteractiveList({
        ...BASE_ARGS,
        buttonLabel: "",
        sections: [{ rows: [ROW] }],
      }),
    ).rejects.toThrow(/requires a buttonLabel/);
  });

  it("sends the right payload shape when valid", async () => {
    let captured: { body: unknown } | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        captured = { body: JSON.parse(String(init.body)) };
        return new Response(
          JSON.stringify({ messages: [{ id: "wamid.LIST" }] }),
          { status: 200 },
        );
      }),
    );

    const result = await sendInteractiveList({
      ...BASE_ARGS,
      buttonLabel: "Open menu",
      sections: [
        {
          title: "Orders",
          rows: [
            { id: "order_1", title: "Order #1", description: "€12" },
            { id: "order_2", title: "Order #2" },
          ],
        },
      ],
    });

    expect(result).toEqual({ messageId: "wamid.LIST" });
    expect(captured).not.toBeNull();
    expect(captured!.body).toMatchObject({
      type: "interactive",
      interactive: {
        type: "list",
        body: { text: "Body text" },
        action: {
          button: "Open menu",
          sections: [
            {
              title: "Orders",
              rows: [
                { id: "order_1", title: "Order #1", description: "€12" },
                { id: "order_2", title: "Order #2" },
              ],
            },
          ],
        },
      },
    });
  });
});

describe("buildTemplateComponents — T7 image header + body + button", () => {
  it("returns an empty array when nothing is given", () => {
    expect(buildTemplateComponents({})).toEqual([]);
  });

  it("builds a header component for an image by Meta media id", () => {
    expect(buildTemplateComponents({ headerImage: { id: "media-123" } })).toEqual([
      { type: "header", parameters: [{ type: "image", image: { id: "media-123" } }] },
    ]);
  });

  it("builds a header component for an image by https link", () => {
    expect(
      buildTemplateComponents({ headerImage: { link: "https://example.com/offer.jpg" } }),
    ).toEqual([
      {
        type: "header",
        parameters: [{ type: "image", image: { link: "https://example.com/offer.jpg" } }],
      },
    ]);
  });

  it("builds a body component from bodyParams, in order", () => {
    expect(buildTemplateComponents({ bodyParams: ["Priya", "20% OFF"] })).toEqual([
      {
        type: "body",
        parameters: [
          { type: "text", text: "Priya" },
          { type: "text", text: "20% OFF" },
        ],
      },
    ]);
  });

  it("omits the body component when bodyParams is empty", () => {
    expect(buildTemplateComponents({ bodyParams: [] })).toEqual([]);
  });

  it("builds a url button component with its dynamic text parameter", () => {
    expect(
      buildTemplateComponents({ buttons: [{ type: "url", index: 0, text: "promo42" }] }),
    ).toEqual([
      {
        type: "button",
        sub_type: "url",
        index: "0",
        parameters: [{ type: "text", text: "promo42" }],
      },
    ]);
  });

  it("builds a quick_reply button component with its payload parameter", () => {
    expect(
      buildTemplateComponents({
        buttons: [{ type: "quick_reply", index: 1, payload: "CLAIM_OFFER" }],
      }),
    ).toEqual([
      {
        type: "button",
        sub_type: "quick_reply",
        index: "1",
        parameters: [{ type: "payload", payload: "CLAIM_OFFER" }],
      },
    ]);
  });

  it("builds every component together, in header → body → button order", () => {
    const components = buildTemplateComponents({
      headerImage: { id: "media-123" },
      bodyParams: ["Priya", "Diwali Sale"],
      buttons: [{ type: "quick_reply", index: 0, payload: "CLAIM_OFFER" }],
    });
    expect(components.map((c) => c.type)).toEqual(["header", "body", "button"]);
    expect(components).toEqual([
      { type: "header", parameters: [{ type: "image", image: { id: "media-123" } }] },
      {
        type: "body",
        parameters: [
          { type: "text", text: "Priya" },
          { type: "text", text: "Diwali Sale" },
        ],
      },
      {
        type: "button",
        sub_type: "quick_reply",
        index: "0",
        parameters: [{ type: "payload", payload: "CLAIM_OFFER" }],
      },
    ]);
  });
});

describe("sendTemplateMessage — T7 image header", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(neverFetch));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends with no components when neither params nor headerImage nor buttons are given", async () => {
    let captured: { body: unknown } | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        captured = { body: JSON.parse(String(init.body)) };
        return new Response(JSON.stringify({ messages: [{ id: "wamid.A" }] }), { status: 200 });
      }),
    );

    await sendTemplateMessage({
      phoneNumberId: "test-phone",
      accessToken: "test-token",
      to: "1234567890",
      templateName: "simple_text",
    });

    expect(captured!.body).toMatchObject({
      template: { name: "simple_text", language: { code: "en_US" } },
    });
    expect((captured!.body as { template: { components?: unknown } }).template.components).toBeUndefined();
  });

  it("sends the full header + body + button payload for an image-header template", async () => {
    let captured: { body: unknown } | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        captured = { body: JSON.parse(String(init.body)) };
        return new Response(JSON.stringify({ messages: [{ id: "wamid.B" }] }), { status: 200 });
      }),
    );

    const result = await sendTemplateMessage({
      phoneNumberId: "test-phone",
      accessToken: "test-token",
      to: "919876543210",
      templateName: "offer_image_v1",
      language: "en_US",
      params: ["Priya", "Rani Boutique", "Flat 30% off", "31 Dec 2026"],
      headerImage: { id: "media-999" },
      buttons: [{ type: "quick_reply", index: 0, payload: "CLAIM_OFFER" }],
    });

    expect(result).toEqual({ messageId: "wamid.B" });
    expect(captured!.body).toMatchObject({
      messaging_product: "whatsapp",
      to: "919876543210",
      type: "template",
      template: {
        name: "offer_image_v1",
        language: { code: "en_US" },
        components: [
          { type: "header", parameters: [{ type: "image", image: { id: "media-999" } }] },
          {
            type: "body",
            parameters: [
              { type: "text", text: "Priya" },
              { type: "text", text: "Rani Boutique" },
              { type: "text", text: "Flat 30% off" },
              { type: "text", text: "31 Dec 2026" },
            ],
          },
          {
            type: "button",
            sub_type: "quick_reply",
            index: "0",
            parameters: [{ type: "payload", payload: "CLAIM_OFFER" }],
          },
        ],
      },
    });
  });

  it("still builds a body-only components array for an existing text-template caller (backward compat)", async () => {
    let captured: { body: unknown } | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        captured = { body: JSON.parse(String(init.body)) };
        return new Response(JSON.stringify({ messages: [{ id: "wamid.C" }] }), { status: 200 });
      }),
    );

    await sendTemplateMessage({
      phoneNumberId: "test-phone",
      accessToken: "test-token",
      to: "1234567890",
      templateName: "legacy_text_template",
      params: ["only-param"],
    });

    expect(captured!.body).toMatchObject({
      template: {
        name: "legacy_text_template",
        components: [{ type: "body", parameters: [{ type: "text", text: "only-param" }] }],
      },
    });
  });
});

describe("uploadMedia", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts multipart form data to /{phoneNumberId}/media and returns the media id", async () => {
    let capturedUrl = "";
    let capturedForm: FormData | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        capturedUrl = url;
        capturedForm = init.body as FormData;
        return new Response(JSON.stringify({ id: "media-abc" }), { status: 200 });
      }),
    );

    const result = await uploadMedia({
      phoneNumberId: "test-phone",
      accessToken: "test-token",
      buffer: Buffer.from("fake-image-bytes"),
      mimeType: "image/jpeg",
      filename: "header.jpg",
    });

    expect(result).toEqual({ mediaId: "media-abc" });
    expect(capturedUrl).toContain("test-phone/media");
    expect(capturedForm).toBeInstanceOf(FormData);
    expect(capturedForm!.get("messaging_product")).toBe("whatsapp");
    expect(capturedForm!.get("type")).toBe("image/jpeg");
    const file = capturedForm!.get("file") as File;
    expect(file.name).toBe("header.jpg");
    expect(file.type).toBe("image/jpeg");
  });

  it("throws a MetaApiError when Meta rejects the upload", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { message: "Unsupported file type", code: 100 } }), {
            status: 400,
          }),
      ),
    );

    await expect(
      uploadMedia({
        phoneNumberId: "test-phone",
        accessToken: "test-token",
        buffer: Buffer.from("x"),
        mimeType: "image/jpeg",
        filename: "header.jpg",
      }),
    ).rejects.toThrow(/Unsupported file type/);
  });
});

describe("getSubscribedApps", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("GETs /{wabaId}/subscribed_apps and returns the data array", async () => {
    let capturedUrl = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        capturedUrl = url;
        return new Response(
          JSON.stringify({ data: [{ whatsapp_business_api_data: { id: "app-1", name: "Watnest" } }] }),
          { status: 200 },
        );
      }),
    );

    const apps = await getSubscribedApps({ wabaId: "waba-1", accessToken: "test-token" });

    expect(capturedUrl).toContain("waba-1/subscribed_apps");
    expect(apps).toEqual([{ whatsapp_business_api_data: { id: "app-1", name: "Watnest" } }]);
  });

  it("returns an empty array when Meta sends no data field", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({}), { status: 200 })));
    const apps = await getSubscribedApps({ wabaId: "waba-1", accessToken: "test-token" });
    expect(apps).toEqual([]);
  });

  it("throws a MetaApiError when Meta rejects the call", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: { message: "Invalid OAuth", code: 190 } }), { status: 401 })),
    );
    await expect(getSubscribedApps({ wabaId: "waba-1", accessToken: "bad" })).rejects.toThrow(/Invalid OAuth/);
  });
});
