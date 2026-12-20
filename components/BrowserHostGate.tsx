"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import {
  localHostInfo,
  loginLocalHost,
  setupLocalHost,
} from "@/lib/browser-storage";
import { AdminDashboard } from "./AdminDashboard";

export function BrowserHostGate() {
  const [host, setHost] = useState<Awaited<
      ReturnType<typeof localHostInfo>
    > | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void localHostInfo()
      .then((value) => {
        if (active) setHost(value);
      })
      .catch(() => {
        if (active)
          setError("無法開啟瀏覽器本機資料庫，請確認瀏覽器允許網站儲存資料。");
      });
    return () => {
      active = false;
    };
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!host || busy) return;
    const form = new FormData(event.currentTarget),
      password = String(form.get("password") ?? "");
    setBusy(true);
    setError("");
    try {
      if (host.exists) await loginLocalHost(password);
      else {
        if (password !== form.get("confirmation"))
          throw new Error("兩次密碼輸入不一致。");
        await setupLocalHost(
          String(form.get("eventName") ?? ""),
          String(form.get("hostName") ?? ""),
          password,
        );
      }
      setHost(await localHostInfo());
    } catch (e) {
      setError(e instanceof Error ? e.message : "無法登入主持台。");
    } finally {
      setBusy(false);
    }
  }
  if (host?.unlocked)
    return (
      <AdminDashboard
        principal={{ id: host.id, name: host.name, email: "", role: "admin" }}
        onLocalLogout={() => setHost({ ...host, unlocked: false })}
      />
    );
  return (
    <main className="auth-page">
      <section className="auth-card">
        <h1>{host?.exists ? "回到聖誕主持台" : "建立你的交換禮物活動"}</h1>
        <p className="auth-intro">
          參加者照片、名單、排版與抽獎紀錄皆保存在這個瀏覽器的本機資料庫。
        </p>
        {!host ? (
          <p role="status">{error || "正在準備本機活動…"}</p>
        ) : (
          <form className="auth-form" onSubmit={submit}>
            {error && (
              <div className="auth-error" role="alert">
                {error}
              </div>
            )}
            {!host.exists ? (
              <>
                <label htmlFor="event-name">活動名稱</label>
                <input
                  id="event-name"
                  name="eventName"
                  defaultValue="Christmas Mystery Gift"
                  required
                  maxLength={120}
                />
                <label htmlFor="host-name">主持人名稱</label>
                <input id="host-name" name="hostName" required maxLength={60} />
              </>
            ) : (
              <p>主持人 {host.name}</p>
            )}
            <label htmlFor="local-password">後台密碼（至少 4 字元）</label>
            <input
              id="local-password"
              name="password"
              type="password"
              required
              minLength={4}
              maxLength={128}
              autoComplete={host.exists ? "current-password" : "new-password"}
            />
            {!host.exists && (
              <>
                <label htmlFor="local-confirmation">確認密碼</label>
                <input
                  id="local-confirmation"
                  name="confirmation"
                  type="password"
                  required
                  autoComplete="new-password"
                />
              </>
            )}
            <button type="submit" className="auth-submit" disabled={busy}>
              {busy ? "處理中…" : host.exists ? "登入主持台" : "建立活動"}
            </button>
            <Link className="auth-back" href="/">
              返回交換禮物舞台
            </Link>
          </form>
        )}
      </section>
    </main>
  );
}
