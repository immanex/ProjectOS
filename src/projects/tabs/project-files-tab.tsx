import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Download, FileImage, FileText, LoaderCircle, RotateCw, Trash2, Upload } from "lucide-react";
import { useAuth } from "@/auth/auth-context";
import { getSupabaseClient } from "@/lib/supabase";
import { useProject } from "@/projects/project-context";
import { useWorkspace } from "@/workspaces/workspace-context";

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

type CleanupOperation = {
  id: string;
  file_id: string | null;
  project_id: string;
  status: "queued" | "running" | "succeeded";
  attempt_count: number;
  safe_error_code: string | null;
  created_at: string;
};

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ACCEPTED_FILES = ".pdf,.txt,.text,.md,.markdown,.png,.jpg,.jpeg,application/pdf,text/plain,text/markdown,image/png,image/jpeg";

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function ProjectFilesTab() {
  const project = useProject();
  const { user } = useAuth();
  const { role } = useWorkspace();
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [downloadUrls, setDownloadUrls] = useState<Record<string, string>>({});
  const [busyFile, setBusyFile] = useState<string | null>(null);
  const [errorText, setErrorText] = useState("");
  const [noticeText, setNoticeText] = useState("");
  const canManageFiles = role === "owner" || role === "admin";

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
  const cleanupsQuery = useQuery({
    queryKey: ["project-file-cleanups", project.id],
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().from("file_cleanup_operations")
        .select("id, file_id, project_id, status, attempt_count, safe_error_code, created_at")
        .eq("project_id", project.id)
        .eq("status", "queued")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as CleanupOperation[];
    },
  });

  const refreshFileQueries = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["project-files", project.id] }),
      queryClient.invalidateQueries({ queryKey: ["project-file-cleanups", project.id] }),
      queryClient.invalidateQueries({ queryKey: ["project-counts", project.id] }),
    ]);
  };

  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      if (file.size < 1 || file.size > MAX_FILE_BYTES) throw new Error("FILE_SIZE");
      const form = new FormData();
      form.append("projectId", project.id);
      form.append("file", file);
      const { data, error } = await getSupabaseClient().functions.invoke("file-upload", { body: form });
      if (error || data?.error) throw new Error("UPLOAD_FAILED");
    },
    onSuccess: async () => {
      setErrorText("");
      setNoticeText("File uploaded.");
      await refreshFileQueries();
    },
    onError: async (error) => {
      setNoticeText("");
      setErrorText(error instanceof Error && error.message === "FILE_SIZE"
        ? "Choose a file no larger than 10 MiB."
        : "The file could not be uploaded. Check that it is a supported PDF, text, Markdown, PNG, or JPEG file.");
      await refreshFileQueries();
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (fileId: string) => {
      const { data, error } = await getSupabaseClient().functions.invoke("file-delete", { body: { fileId } });
      if (error || data?.error) throw new Error("DELETE_FAILED");
      return Boolean(data?.cleanupPending);
    },
    onSuccess: async (cleanupPending) => {
      setErrorText("");
      setNoticeText(cleanupPending
        ? "The file is hidden. Storage cleanup is queued and can be retried below."
        : "File deleted.");
      await refreshFileQueries();
    },
    onError: () => {
      setNoticeText("");
      setErrorText("The file could not be deleted. It may have already been removed or your access may have changed.");
    },
  });

  const retryCleanupMutation = useMutation({
    mutationFn: async (operationId: string) => {
      const { data, error } = await getSupabaseClient().functions.invoke("file-cleanup-retry", { body: { operationId } });
      if (error || data?.error) throw new Error("CLEANUP_RETRY_FAILED");
      return Boolean(data?.cleanupPending);
    },
    onSuccess: async (cleanupPending) => {
      setErrorText("");
      setNoticeText(cleanupPending ? "Storage cleanup is still pending." : "Storage cleanup completed.");
      await refreshFileQueries();
    },
    onError: () => setErrorText("Storage cleanup could not be retried. You can try again later."),
  });

  async function prepareDownload(file: ProjectFile) {
    setBusyFile(file.id);
    setErrorText("");
    try {
      const { data, error } = await getSupabaseClient().storage.from("project-files")
        .createSignedUrl(file.storage_path, 600, { download: file.original_name });
      if (error || !data?.signedUrl) throw error ?? new Error("SIGNED_URL_MISSING");
      setDownloadUrls((current) => ({ ...current, [file.id]: data.signedUrl }));
    } catch {
      setErrorText("We couldn't prepare that file. You may no longer have access to it.");
    } finally {
      setBusyFile(null);
    }
  }

  function requestDelete(file: ProjectFile) {
    if (!window.confirm(`Delete “${file.original_name}” from this project?`)) return;
    setNoticeText("");
    deleteMutation.mutate(file.id);
  }

  return (
    <section className="overflow-hidden rounded-xl border border-[#26344a] bg-[#121a29]">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#27344a] px-5 py-4">
        <div>
          <h2 className="text-sm font-bold text-[#eff4ff]">Project files</h2>
          <p className="mt-1 text-xs text-[#8190a9]">Private files that your current project access allows you to read.</p>
        </div>
        <div className="flex items-center gap-2">
          <input
            accept={ACCEPTED_FILES}
            className="sr-only"
            disabled={uploadMutation.isPending}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) uploadMutation.mutate(file);
            }}
            ref={inputRef}
            type="file"
          />
          <button
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#51488b] bg-[#2c2851] px-3 py-2 text-xs font-semibold text-[#dedaff] hover:bg-[#393365] disabled:opacity-60"
            disabled={uploadMutation.isPending}
            onClick={() => inputRef.current?.click()}
            type="button"
          >
            {uploadMutation.isPending ? <LoaderCircle className="animate-spin" size={13} /> : <Upload size={13} />}
            {uploadMutation.isPending ? "Uploading…" : "Upload file"}
          </button>
        </div>
      </header>
      <div className="space-y-3 px-5 pt-4">
        <p className="text-[11px] text-[#8190a9]">PDF, plain text, Markdown, PNG, or JPEG. Maximum size: 10 MiB.</p>
        {errorText && <p className="rounded-lg border border-[#743749] bg-[#3d1f2c] px-4 py-3 text-sm text-[#ffd0d8]" role="alert">{errorText}</p>}
        {noticeText && <p className="rounded-lg border border-[#3e604e] bg-[#1c352d] px-4 py-3 text-sm text-[#bcebd2]" role="status">{noticeText}</p>}
      </div>
      <div className="p-5">
        {cleanupsQuery.data && cleanupsQuery.data.length > 0 && (
          <div className="mb-5 rounded-lg border border-[#69552f] bg-[#30291d] p-4">
            <div className="flex items-start gap-2 text-sm font-semibold text-[#ffe2a8]"><AlertTriangle size={16} /> Storage cleanup pending</div>
            <p className="mt-1 text-xs text-[#c9b98f]">Deleted files are already hidden. Retry cleanup to remove their stored copies.</p>
            <ul className="mt-3 space-y-2">
              {cleanupsQuery.data.map((operation) => (
                <li className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-[#241f17] px-3 py-2" key={operation.id}>
                  <span className="text-xs text-[#ddd1b4]">Cleanup attempt {operation.attempt_count + 1}</span>
                  <button
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#69552f] px-2.5 py-1.5 text-xs font-semibold text-[#ffe2a8] hover:bg-[#39311f] disabled:opacity-60"
                    disabled={retryCleanupMutation.isPending}
                    onClick={() => retryCleanupMutation.mutate(operation.id)}
                    type="button"
                  ><RotateCw size={12} /> Retry</button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {cleanupsQuery.isError && <p className="mb-4 text-xs text-[#e9b9c4]" role="status">Pending storage cleanup status is unavailable.</p>}
        {filesQuery.isLoading && <p className="py-12 text-center text-sm text-[#8c9ab2]" role="status">Loading files…</p>}
        {filesQuery.isError && <div className="rounded-lg border border-[#743749] bg-[#3d1f2c] p-4 text-sm text-[#ffd0d8]" role="alert">Files couldn't load. <button className="ml-2 font-bold underline" onClick={() => void filesQuery.refetch()} type="button">Retry</button></div>}
        {!filesQuery.isLoading && !filesQuery.isError && filesQuery.data?.length === 0 && <div className="rounded-lg border border-dashed border-[#34435d] px-5 py-12 text-center"><FileText className="mx-auto text-[#8e80e9]" size={23} /><p className="mt-3 text-sm font-semibold text-white">No files in this project</p><p className="mt-1 text-xs text-[#8c9ab2]">Upload a document or image to share it with this project.</p></div>}
        {filesQuery.data && filesQuery.data.length > 0 && (
          <div className="divide-y divide-[#263246]">
            {filesQuery.data.map((file) => {
              const canDelete = file.uploader_id === user?.id || canManageFiles;
              return (
                <article className="flex flex-wrap items-center gap-3 py-4 first:pt-0 last:pb-0" key={file.id}>
                  <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-[#29264c] text-[#aba2ff]">{file.verified_mime_type.startsWith("image/") ? <FileImage size={18} /> : <FileText size={18} />}</span>
                  <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-white">{file.original_name}</p><p className="mt-1 text-[10px] text-[#8190a9]">{formatSize(file.size_bytes)} · {file.verified_mime_type} · {new Date(file.created_at).toLocaleDateString()}</p></div>
                  {downloadUrls[file.id] ? <a className="inline-flex items-center gap-1.5 rounded-lg border border-[#34435d] px-3 py-2 text-xs font-semibold text-[#cbd5ed] hover:bg-[#202942]" href={downloadUrls[file.id]} rel="noreferrer" target="_blank"><Download size={13} /> Download</a> : <button className="inline-flex items-center gap-1.5 rounded-lg border border-[#34435d] px-3 py-2 text-xs font-semibold text-[#cbd5ed] hover:bg-[#202942] disabled:opacity-60" disabled={busyFile === file.id} onClick={() => void prepareDownload(file)} type="button">{busyFile === file.id ? <LoaderCircle className="animate-spin" size={13} /> : <Download size={13} />} Prepare download</button>}
                  {canDelete && <button aria-label={`Delete ${file.original_name}`} className="inline-flex items-center gap-1.5 rounded-lg border border-[#553443] px-3 py-2 text-xs font-semibold text-[#e9b9c4] hover:bg-[#35232d] disabled:opacity-60" disabled={deleteMutation.isPending} onClick={() => requestDelete(file)} type="button"><Trash2 size={13} /> Delete</button>}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
