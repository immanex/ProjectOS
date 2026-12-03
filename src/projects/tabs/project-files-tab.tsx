import { useState } from "react";
import { Download, FileImage, FileText, LoaderCircle, Upload } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { getSupabaseClient } from "@/lib/supabase";
import { useProject } from "@/projects/project-context";

type ProjectFile = {
  id: string;
  project_id: string;
  uploader_id: string;
  original_name: string;
  storage_path: string;
  size_bytes: number;
  verified_mime_type: string;
  created_at: string;
};

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function ProjectFilesTab() {
  const project = useProject();
  const [downloadUrls, setDownloadUrls] = useState<Record<string, string>>({});
  const [busyFile, setBusyFile] = useState<string | null>(null);
  const [errorText, setErrorText] = useState("");
  const filesQuery = useQuery({
    queryKey: ["project-files", project.id],
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().from("files")
        .select("id, project_id, uploader_id, original_name, storage_path, size_bytes, verified_mime_type, created_at")
        .eq("project_id", project.id)
        .is("deleted_at", null)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as ProjectFile[];
    },
  });

  async function prepareDownload(file: ProjectFile) {
    setBusyFile(file.id);
    setErrorText("");
    try {
      const { data, error } = await getSupabaseClient().storage.from("project-files").createSignedUrl(file.storage_path, 600);
      if (error || !data?.signedUrl) throw error ?? new Error("SIGNED_URL_MISSING");
      setDownloadUrls((current) => ({ ...current, [file.id]: data.signedUrl }));
    } catch {
      setErrorText("We couldn't prepare that file. You may no longer have access to it.");
    } finally {
      setBusyFile(null);
    }
  }

  return (
    <section className="overflow-hidden rounded-xl border border-[#26344a] bg-[#121a29]">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#27344a] px-5 py-4">
        <div><h2 className="text-sm font-bold text-[#eff4ff]">Project files</h2><p className="mt-1 text-xs text-[#8190a9]">Private files that your current project access allows you to read.</p></div>
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#34435d] bg-[#172137] px-3 py-2 text-[10px] font-semibold text-[#9caac2]"><Upload size={13} /> Secure upload in progress</span>
      </header>
      {errorText && <p className="mx-5 mt-4 rounded-lg border border-[#743749] bg-[#3d1f2c] px-4 py-3 text-sm text-[#ffd0d8]" role="alert">{errorText}</p>}
      <div className="p-5">
        {filesQuery.isLoading && <p className="py-12 text-center text-sm text-[#8c9ab2]" role="status">Loading files…</p>}
        {filesQuery.isError && <div className="rounded-lg border border-[#743749] bg-[#3d1f2c] p-4 text-sm text-[#ffd0d8]" role="alert">Files couldn't load. <button className="ml-2 font-bold underline" onClick={() => void filesQuery.refetch()} type="button">Retry</button></div>}
        {!filesQuery.isLoading && !filesQuery.isError && filesQuery.data?.length === 0 && <div className="rounded-lg border border-dashed border-[#34435d] px-5 py-12 text-center"><FileText className="mx-auto text-[#8e80e9]" size={23} /><p className="mt-3 text-sm font-semibold text-white">No files in this project</p><p className="mt-1 text-xs text-[#8c9ab2]">File uploads will be available when the server-side upload service is enabled.</p></div>}
        {filesQuery.data && filesQuery.data.length > 0 && (
          <div className="divide-y divide-[#263246]">
            {filesQuery.data.map((file) => (
              <article className="flex flex-wrap items-center gap-3 py-4 first:pt-0 last:pb-0" key={file.id}>
                <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-[#29264c] text-[#aba2ff]">{file.verified_mime_type.startsWith("image/") ? <FileImage size={18} /> : <FileText size={18} />}</span>
                <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-white">{file.original_name}</p><p className="mt-1 text-[10px] text-[#8190a9]">{formatSize(file.size_bytes)} · {file.verified_mime_type} · {new Date(file.created_at).toLocaleDateString()}</p></div>
                {downloadUrls[file.id] ? <a className="inline-flex items-center gap-1.5 rounded-lg border border-[#34435d] px-3 py-2 text-xs font-semibold text-[#cbd5ed] hover:bg-[#202942]" href={downloadUrls[file.id]} rel="noreferrer" target="_blank"><Download size={13} /> Download</a> : <button className="inline-flex items-center gap-1.5 rounded-lg border border-[#34435d] px-3 py-2 text-xs font-semibold text-[#cbd5ed] hover:bg-[#202942] disabled:opacity-60" disabled={busyFile === file.id} onClick={() => void prepareDownload(file)} type="button">{busyFile === file.id ? <LoaderCircle className="animate-spin" size={13} /> : <Download size={13} />} Prepare download</button>}
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
