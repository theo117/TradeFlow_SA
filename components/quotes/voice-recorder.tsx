"use client";

import { useEffect, useRef, useState } from "react";
import type { Service } from "@/lib/types";
import { currency } from "@/lib/utils";

type Line = { service_id: string; quantity: number };
type Proposal = {
  blocked?: boolean;
  customer: string | null;
  items: { description: string; quantity: number | null; unit_price: string | number | null }[];
  confirm?: string;
  reason?: string;
};
type Props = { services: Service[]; customer?: string; apply: (lines: Line[]) => void };
const normal = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const button = "rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-50";

export function VoiceRecorder({ services, customer, apply }: Props) {
  const [text, setText] = useState("");
  const [preview, show] = useState<Proposal | null>(null);
  const [status, setStatus] = useState("idle");
  const [message, tell] = useState("");
  const stop = useRef<((discard: boolean) => void) | null>(null);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; stop.current?.(true); };
  }, []);

  async function request(body: Blob | string, rate?: number) {
    setStatus("busy");
    show(null);
    tell(rate ? "Transcribing…" : "Checking services…");
    try {
      const response = await fetch("/api/voice/transcribe", {
        method: "POST", body,
        headers: { "X-Voice": "pcm", "X-Rate": String(rate ?? 0),
          "Content-Type": rate ? "application/octet-stream" : "application/json" }
      });
      if (!response.ok || response.redirected) {
        tell(response.status === 429 ? "Busy. Try again." : "Check sign-in and microphone input, or try again shortly.");
        return;
      }
      const data = await response.json();
      if (rate) {
        setText(data.text);
        tell(data.text ? "Check the transcript before matching." : "No speech detected.");
      } else {
        show(data);
        tell(data.reason || data.confirm || (data.items.length ? "Check every service, quantity and price." : "Rephrase or enter items manually."));
      }
    } catch { tell("Voice unavailable. Use the manual form."); }
    finally { setStatus("idle"); }
  }

  async function record() {
    setStatus("starting");
    show(null);
    tell("Allow microphone access.");
    let stream: MediaStream | undefined;
    let ctx: AudioContext | undefined;
    try {
      ctx = new AudioContext();
      await ctx.resume();
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!active.current) { stream.getTracks().forEach(t => t.stop()); void ctx.close(); return; }
      const source = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      const chunks: ArrayBuffer[] = [];
      const rate = ctx.sampleRate;
      proc.onaudioprocess = e => {
        const input = e.inputBuffer.getChannelData(0);
        const buf = new ArrayBuffer(input.length * 2);
        const view = new DataView(buf);
        input.forEach((n, i) => view.setInt16(i * 2, Math.min(32767, Math.max(-32768, Math.round(n * 32767))), true));
        chunks.push(buf);
      };
      source.connect(proc);
      proc.connect(ctx.destination);
      const timer = window.setTimeout(() => stop.current?.(false), 30000);
      stop.current = discard => {
        clearTimeout(timer);
        stop.current = null;
        proc.onaudioprocess = null;
        proc.disconnect();
        stream?.getTracks().forEach(t => t.stop());
        void ctx?.close();
        if (!discard) void request(new Blob(chunks), rate);
        else { setStatus("idle"); tell("Recording discarded."); }
      };
      setStatus("recording");
      tell("Recording up to 30 seconds. Stop to transcribe.");
    } catch {
      stream?.getTracks().forEach(t => t.stop());
      void ctx?.close();
      setStatus("idle");
      tell("Check microphone permissions or type below.");
    }
  }

  const lines = (preview?.items ?? []).map(item => {
    const candidates = services.filter(s => normal(s.name) === normal(item.description));
    const service = candidates.length === 1 ? candidates[0] : undefined;
    const valid = service && item.unit_price != null && Number(item.unit_price) === Number(service.price)
      && item.quantity != null && Number.isSafeInteger(item.quantity) && item.quantity > 0;
    return { item, service, valid };
  });
  const mismatch = preview?.customer && normal(preview.customer) !== normal(customer ?? "");
  const ready = !!preview && !preview.blocked && !mismatch && lines.length > 0 && lines.every(line => line.valid);
  return (
    <section className="space-y-3 rounded-3xl border border-teal-200 bg-teal-50 p-5 text-slate-900">
      <h3 className="font-semibold">TradeFlow Voice</h3>
      {!customer ? <p>Select a customer to start.</p> : <>
        <p className="text-sm">For {customer}. Say the service name, quantity and price. Review the transcript before applying it to your quote.</p>
        {status === "recording" ? <>
          <button type="button" className={button} onClick={() => stop.current?.(false)}>Stop and transcribe</button>
          <button type="button" className={button} onClick={() => stop.current?.(true)}>Discard</button>
        </> : <button className={button} type="button" disabled={status !== "idle"} onClick={record}>Record quote</button>}
        <p className="text-xs">Audio is sent to TradeFlow for transcription.</p>
        <textarea className="w-full rounded-xl border p-3" aria-label="Voice transcript" maxLength={500}
          placeholder="2 taps at R350 each, labour R600" value={text} disabled={status !== "idle"}
          onChange={e => { setText(e.target.value); show(null); tell(""); }} />
        <button type="button" className={button} disabled={!text.trim() || status !== "idle"}
          onClick={() => {
            const t = text.trim();
            const full = /^(quote\b|please\b|make\b|create\b|prepare\b|can\b|could\b|would\b|i need\b|quotation\b)/i.test(t);
            const value = full ? t : "Make a quote for " + t;
            if (value.length > 500) { tell("Shorten the transcript."); return; }
            void request(JSON.stringify({ text: value }));
          }}>Match services</button>
        <p role="status">{message}</p>
        {mismatch && <p>Spoken customer differs from selection. Correct the transcript.</p>}
        {lines.map(({item,service,valid}, i) => (
          <p key={i}>{item.description} · {item.quantity ?? "?"} × {item.unit_price == null ? "?" : currency(Number(item.unit_price))}
            {valid ? " · Matched" : service ? " · Check quantity and catalogue price " + currency(Number(service.price)) : " · No unique service match"}
          </p>
        ))}
        {ready && <button className={button} type="button" onClick={() => {
          if (!window.confirm("Confirm all prices and replace every current quote item for " + customer + "?")) return;
          apply(lines.map(({item,service}) => ({service_id: service!.id, quantity: Number(item.quantity)})));
          show(null); tell("Items replaced. Check the draft below before saving.");
        }}>Replace quote items</button>}
      </>}
    </section>
  );
}
