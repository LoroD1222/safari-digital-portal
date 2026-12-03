"use client";
import { useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { ATTACHMENT, compressFile } from "@/lib/compress";
import { Icon } from "@/components/icons";

export const MAX_IMAGES = 8;
type Up = { key: string; path: string | null; preview: string; error?: string };

// Pictures (screenshots) uploaded straight to private storage as soon as they're picked or pasted.
export function useTaskImages() {
  const [list, setList] = useState<Up[]>([]);
  const add = async (files: FileList | File[]) => {
    const picked = Array.from(files).filter((f) => f.type.startsWith("image/")).slice(0, MAX_IMAGES - list.length);
    for (const f of picked) {
      const key = crypto.randomUUID();
      setList((l) => [...l, { key, path: null, preview: URL.createObjectURL(f) }]);
      try {
        const file = await compressFile(f, ATTACHMENT);
        if (file.size > 20 * 1024 * 1024) throw new Error("Pictures can be up to 20 MB.");
        const ext = (file.type.split("/")[1] || "png").replace("jpeg", "jpg");
        const path = `tasks/${crypto.randomUUID()}.${ext}`;
        const { error } = await createClient().storage.from("dev-task-files").upload(path, file, { contentType: file.type || "image/png" });
        if (error) throw new Error(/bucket/i.test(error.message) ? "Run 0040_developer_role.sql in Supabase first." : error.message);
        setList((l) => l.map((u) => (u.key === key ? { ...u, path } : u)));
      } catch (e) {
        setList((l) => l.map((u) => (u.key === key ? { ...u, error: e instanceof Error ? e.message : "Didn't upload." } : u)));
      }
    }
  };
  const remove = (key: string) => setList((l) => l.filter((u) => u.key !== key));
  return {
    list, add, remove,
    paths: list.filter((u) => u.path).map((u) => u.path!) as string[],
    uploading: list.some((u) => !u.path && !u.error),
    clear: () => setList([]),
    // Paste a screenshot straight into a text box.
    onPaste: (e: React.ClipboardEvent) => {
      const files = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/"));
      if (files.length) { e.preventDefault(); void add(files); }
    },
  };
}

export function ImagePicker({ img, label = "Add image" }: { img: ReturnType<typeof useTaskImages>; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {img.list.map((u) => (
        <span key={u.key} className="relative">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={u.preview} alt="" className={`size-14 rounded-control border border-line object-cover ${u.path ? "" : "opacity-50"}`} />
          {u.error && <span className="absolute inset-0 flex items-center justify-center rounded-control bg-[rgba(180,35,24,0.75)] px-1 text-center text-[9px] leading-tight text-white" title={u.error}>Failed</span>}
          <button type="button" onClick={() => img.remove(u.key)} aria-label="Remove picture"
            className="absolute -right-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full bg-ink text-white"><Icon name="close" size={11} /></button>
        </span>
      ))}
      {img.list.length < MAX_IMAGES && (
        <button type="button" onClick={() => input.current?.click()} className="inline-flex h-8 items-center gap-1.5 rounded-control border border-field bg-white px-2.5 text-[13px] font-medium hover:bg-sidebar">
          <Icon name="paperclip" size={14} />{label}
        </button>
      )}
      {img.uploading && <span className="text-xs text-slate">Uploading…</span>}
      <input ref={input} type="file" accept="image/*" multiple className="sr-only" onChange={(e) => { if (e.target.files) void img.add(e.target.files); e.target.value = ""; }} />
    </div>
  );
}

// Thumbnails that open the full picture in a new tab.
export function Thumbs({ paths, urls }: { paths: string[]; urls: Record<string, string> }) {
  const shown = paths.filter((p) => urls[p]);
  if (!shown.length) return null;
  return (
    <span className="flex flex-wrap gap-2">
      {shown.map((p) => (
        <a key={p} href={urls[p]} target="_blank" rel="noopener noreferrer" className="block">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={urls[p]} alt="Attached picture" className="h-20 max-w-[160px] rounded-control border border-line object-cover hover:opacity-90" />
        </a>
      ))}
    </span>
  );
}
