/**
 * D1's "bulk submit to Meta" — loops a pack's `PackTemplateSpec`s (one
 * entry per language each, since Meta templates are per-language) through
 * the existing single-template submit path (createCustomTemplate,
 * INDUSTRY_FLOW_PACKS.md Part D1: "using the existing template submit
 * + resumable upload for image headers") instead of inventing a second
 * one. A header's asset comes from the pack's own placeholder file
 * under assets/templates/<pack.key>/ — the owner is expected to
 * replace these with real art before relying on the result in
 * production (STATUS.md).
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createCustomTemplate, normalizeTemplateName, type CustomTemplateInput } from "@/lib/whatsapp/custom-template";
import type { IndustryPackManifest, PackTemplateSpec } from "./types";

export interface SubmitPackTemplatesArgs {
  db: SupabaseClient;
  userId: string;
  businessId: string;
  wabaId: string;
  accessToken: string;
  appId?: string;
  pack: IndustryPackManifest;
  /** Defaults to every template the pack declares. */
  templateKeys?: string[];
  /** Injectable for tests — defaults to a real disk read. */
  readAsset?: (relPath: string) => Buffer;
}

export interface SubmitTemplateResult {
  templateKey: string;
  language: string;
  name: string;
  success: boolean;
  status?: string;
  error?: string;
  field?: string;
  rowId?: string;
}

function defaultReadAsset(packKey: string, assetFile: string): Buffer {
  return readFileSync(join(process.cwd(), "assets", "templates", packKey, assetFile));
}

function categoryForRow(category: PackTemplateSpec["category"]): "Marketing" | "Utility" {
  return category === "MARKETING" ? "Marketing" : "Utility";
}

export async function submitPackTemplates(args: SubmitPackTemplatesArgs): Promise<SubmitTemplateResult[]> {
  const { db, userId, businessId, wabaId, accessToken, appId, pack, templateKeys, readAsset } = args;
  const specs = pack.templates.filter((t) => !templateKeys || templateKeys.includes(t.key));
  const results: SubmitTemplateResult[] = [];

  for (const spec of specs) {
    for (const lang of Object.keys(spec.body)) {
      const name = normalizeTemplateName(`${pack.key}_${spec.key}`);
      const input: CustomTemplateInput = {
        name,
        language: lang,
        category: spec.category,
        headerType: spec.header,
        bodyText: spec.body[lang],
        bodyExamples: spec.sampleValues ?? [],
      };

      let headerMediaBuffer: Buffer<ArrayBuffer> | undefined;
      if (spec.header !== "none") {
        if (!spec.assetFile) {
          results.push({
            templateKey: spec.key,
            language: lang,
            name,
            success: false,
            error: `No asset placeholder declared for a ${spec.header} header.`,
            field: "headerMedia",
          });
          continue;
        }
        try {
          headerMediaBuffer = ((readAsset ?? ((f: string) => defaultReadAsset(pack.key, f)))(
            spec.assetFile,
          ) as Buffer<ArrayBuffer>);
        } catch (e) {
          results.push({
            templateKey: spec.key,
            language: lang,
            name,
            success: false,
            error: `Could not read header asset: ${(e as Error).message}`,
            field: "headerMedia",
          });
          continue;
        }
      }

      const result = await createCustomTemplate({ wabaId, accessToken, appId, input, headerMediaBuffer });
      if (!result.success) {
        results.push({
          templateKey: spec.key,
          language: lang,
          name,
          success: false,
          error: result.error,
          field: result.field,
        });
        continue;
      }

      const { data: inserted, error: insertErr } = await db
        .from("message_templates")
        .insert({
          user_id: userId,
          business_id: businessId,
          waba_id: wabaId,
          name,
          category: categoryForRow(spec.category),
          language: lang,
          header_type: spec.header === "none" ? null : spec.header,
          body_text: spec.body[lang],
          status: "Pending" as const,
          meta_template_id: result.id ?? null,
        })
        .select("id")
        .single();

      results.push({
        templateKey: spec.key,
        language: lang,
        name,
        success: true,
        status: result.status,
        rowId: insertErr ? undefined : (inserted as { id: string } | null)?.id,
      });
    }
  }

  return results;
}
