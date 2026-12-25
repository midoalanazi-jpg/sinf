import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, serviceRoleKey);

    const { data: configRows, error: cfgErr } = await supabase
      .from("push_config")
      .select("key, value");
    if (cfgErr || !configRows) {
      return json({ error: "Failed to load push config" }, 500);
    }

    const cfg: Record<string, string> = {};
    for (const r of configRows) cfg[r.key] = r.value;

    const publicKey = cfg.vapid_public_key;
    const privateKey = cfg.vapid_private_key;
    const subject = cfg.vapid_subject || "mailto:admin@sinf-roastery.local";
    if (!publicKey || !privateKey) {
      return json({ error: "VAPID keys not configured" }, 500);
    }

    webpush.setVapidDetails(subject, publicKey, privateKey);

    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "");

    if (action === "public-key") {
      return json({ publicKey });
    }

    if (action === "subscribe") {
      const sub = body.subscription;
      if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) {
        return json({ error: "Invalid subscription object" }, 400);
      }
      const userName = body.userName ? String(body.userName).slice(0, 60) : null;
      const { error } = await supabase
        .from("push_subscriptions")
        .upsert(
          {
            endpoint: String(sub.endpoint),
            p256dh: String(sub.keys.p256dh),
            auth: String(sub.keys.auth),
            user_name: userName,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "endpoint" }
        );
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true });
    }

    if (action === "unsubscribe") {
      const endpoint = String(body.endpoint || "");
      if (!endpoint) return json({ error: "Missing endpoint" }, 400);
      await supabase.from("push_subscriptions").delete().eq("endpoint", endpoint);
      return json({ ok: true });
    }

    if (action === "notify") {
      const title = String(body.title || "محمصة صنف").slice(0, 120);
      const message = String(body.body || "").slice(0, 300);
      const tag = String(body.tag || "sinf-update").slice(0, 60);
      const url = String(body.url || "./").slice(0, 200);

      const { data: subs, error } = await supabase
        .from("push_subscriptions")
        .select("id, endpoint, p256dh, auth");
      if (error) return json({ error: error.message }, 500);
      if (!subs || subs.length === 0) {
        return json({ ok: true, sent: 0, failed: 0 });
      }

      const payload = JSON.stringify({ title, body: message, tag, url });
      let sent = 0;
      let failed = 0;
      const expiredIds: string[] = [];

      await Promise.all(
        subs.map(async (s) => {
          try {
            await webpush.sendNotification(
              {
                endpoint: s.endpoint,
                keys: { p256dh: s.p256dh, auth: s.auth },
              },
              payload
            );
            sent++;
          } catch (err: unknown) {
            failed++;
            const status = (err as { statusCode?: number })?.statusCode;
            if (status === 404 || status === 410) {
              expiredIds.push(s.id);
            }
          }
        })
      );

      if (expiredIds.length > 0) {
        await supabase.from("push_subscriptions").delete().in("id", expiredIds);
      }

      return json({ ok: true, sent, failed, removed: expiredIds.length });
    }

    return json({ error: "Unknown action" }, 400);
  } catch (err: unknown) {
    return json({ error: String((err as Error)?.message || err) }, 500);
  }
});
