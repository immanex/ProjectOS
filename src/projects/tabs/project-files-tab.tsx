import { useRef, useState, type DragEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileImage, FileText, FolderOpen, MoreHorizontal, Trash2, Upload } from "lucide-react";
import { useAuth } from "@/auth/auth-context";
import { Button } from "@/components/ui/button";
import { List } from "@/components/ui/card";
import { confirmAction } from "@/components/ui/confirm";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Notice } from "@/components/ui/notice";
import { EmptyState, ErrorState, LoadingLine, SkeletonList } from "@/components/ui/states";
import { TimeAgo } from "@/components/ui/time-ago";
import { cn } from "@/lib/cn";
import { count, fileSize } from "@/lib/format";
import { getSupabaseClient } from "@/lib/supabase";
import { useProject } from "@/projects/project-context";
import { useNames, useProjectFiles, type ProjectFile } from "@/projects/project-data";
import { useWorkspace } from "@/workspaces/workspace-context";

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

function kindOf(mime: string) {
  if (mime === "application/pdf") return "PDF";
  if (mime === "text/markdown") return "Markdown";
  if (mime.startsWith("text/")) return "Text";
  if (mime === "image/png") return "PNG image";
  if (mime === "image/jpeg") return "JPEG image";
  return "File";
}

export default function ProjectFilesTab() {
  const project = useProject();
  const { user } = useAuth();
  const { role } = useWorkspace();
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busyFile, setBusyFile] = useState<string | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [errorText, setErrorText] = useState("");
  const [noticeText, setNoticeText] = useState("");
  const canManageFiles = role === "owner" || role === "admin";
  // The upload service only accepts files for active projects.
  const canUpload = project.status === "active";

  const filesQuery = useProjectFiles(project.id);
  const files = filesQuery.data ?? [];
  const names = useNames(files.map((file) => file.uploader_id));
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
    onMutate: (file) => setUploading(file.name),
    onSuccess: async (_, file) => {
      setErrorText("");
      setNoticeText(`${file.name} was uploaded.`);
      await refreshFileQueries();
    },
    onError: async (error) => {
      setNoticeText("");
      setErrorText(error instanceof Error && error.message === "FILE_SIZE"
        ? "Choose a file no larger than 10 MB."
        : "The file couldn't be uploaded. Check that it's a PDF, text, Markdown, PNG or JPEG file, then try again.");
      await refreshFileQueries();
    },
    onSettled: () => setUploading(null),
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
        ? "The file is gone from the project. Its stored copy is still waiting to be removed; you can try that again below."
        : "The file was deleted.");
      await refreshFileQueries();
    },
    onError: () => {
      setNoticeText("");
      setErrorText("The file couldn't be deleted. It may already be gone, or your access may have changed.");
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
      setNoticeText(cleanupPending ? "The stored copy is still waiting to be removed." : "The stored copy was removed.");
      await refreshFileQueries();
    },
    onError: () => setErrorText("That couldn't be tried again just now. Try again later."),
  });

  /** Signed links last ten minutes and name the file, so the browser saves it rather than leaving the page. */
  async function download(file: ProjectFile) {
    setBusyFile(file.id);
    setErrorText("");
    try {
      const { data, error } = await getSupabaseClient().storage.from("project-files")
        .createSignedUrl(file.storage_path, 600, { download: file.original_name });
      if (error || !data?.signedUrl) throw error ?? new Error("SIGNED_URL_MISSING");
      const link = document.createElement("a");
      link.href = data.signedUrl;
      link.rel = "noreferrer";
      document.body.append(link);
      link.click();
      link.remove();
    } catch {
      setErrorText("We couldn't get that file. You may no longer have access to it.");
    } finally {
      setBusyFile(null);
    }
  }

  async function requestDelete(file: ProjectFile) {
    const confirmed = await confirmAction({
      title: `Delete ${file.original_name}?`,
      description: "It will be removed from this project for everyone.",
      confirmLabel: "Delete file",
      tone: "danger",
    });
    if (!confirmed) return;
    setNoticeText("");
    deleteMutation.mutate(file.id);
  }

  const upload = (file: File | undefined) => { if (file && !uploadMutation.isPending) uploadMutation.mutate(file); };
  const dragHandlers = canUpload ? {
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      setDragging(true);
    },
    onDragLeave: (event: DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
    },
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      setDragging(false);
      upload(event.dataTransfer.files[0]);
    },
  } : {};
  const uploadButton = (
    <Button loading={uploadMutation.isPending} onClick={() => inputRef.current?.click()}>
      {!uploadMutation.isPending && <Upload aria-hidden="true" />}Upload a file
    </Button>
  );
  const pendingCleanups = cleanupsQuery.data ?? [];

  return (
    <div className={cn("relative rounded-2xl transition-colors", dragging && "bg-accent/40 outline-2 outline-offset-8 outline-primary outline-dashed")} {...dragHandlers}>
      {/* Opened by the Upload button, which is what people and screen readers use, so the input itself stays out of the way. */}
      <input
        accept={ACCEPTED_FILES}
        className="hidden"
        disabled={uploadMutation.isPending || !canUpload}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          upload(file);
        }}
        ref={inputRef}
        tabIndex={-1}
        type="file"
      />

      {(filesQuery.isPending || files.length > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <p className="text-13 text-muted-foreground">
            {canUpload ? "PDF, text, Markdown, PNG or JPEG, up to 10 MB. You can also drop a file here." : "Files in an archived project can be read and downloaded."}
          </p>
          {canUpload && uploadButton}
        </div>
      )}

      {uploading && <LoadingLine className="mt-5">Uploading {uploading}</LoadingLine>}
      {errorText && <Notice className="mt-5" onDismiss={() => setErrorText("")} tone="danger">{errorText}</Notice>}
      {noticeText && <Notice className="mt-5" onDismiss={() => setNoticeText("")} tone="success">{noticeText}</Notice>}

      {pendingCleanups.length > 0 && (
        <Notice className="mt-5" title={`${count(pendingCleanups.length, "deleted file is", "deleted files are")} still stored`} tone="warning">
          <p>They're already gone from the project. Removing the stored copies didn't finish, so it can be tried again.</p>
          <ul className="mt-2 space-y-1.5">
            {pendingCleanups.map((operation) => (
              <li className="flex flex-wrap items-center justify-between gap-2" key={operation.id}>
                <span>Deleted <TimeAgo value={operation.created_at} />, tried {count(operation.attempt_count, "time")}</span>
                <Button
                  loading={retryCleanupMutation.isPending && retryCleanupMutation.variables === operation.id}
                  disabled={retryCleanupMutation.isPending}
                  onClick={() => retryCleanupMutation.mutate(operation.id)}
                  size="sm"
                  variant="outline"
                >
                  Try again
                </Button>
              </li>
            ))}
          </ul>
        </Notice>
      )}
      {cleanupsQuery.isError && <p className="mt-5 text-13 text-muted-foreground">Whether any deleted files are still stored couldn't be checked.</p>}

      <div className="mt-5">
        {filesQuery.isPending ? (
          <SkeletonList label="Loading files" rows={3} />
        ) : filesQuery.isError ? (
          <ErrorState onRetry={() => void filesQuery.refetch()} retrying={filesQuery.isFetching} title="Files didn't load" />
        ) : files.length === 0 ? (
          <EmptyState action={canUpload ? uploadButton : undefined} icon={<FolderOpen />} title="No files yet">
            {canUpload
              ? "Share plans, quotes and photos with everyone in the project. Drop a file here, or choose one. PDF, text, Markdown, PNG or JPEG, up to 10 MB."
              : "Nothing was shared here before the project was archived."}
          </EmptyState>
        ) : (
          <List>
            {files.map((file) => {
              const canDelete = file.uploader_id === user?.id || canManageFiles;
              const Icon = file.verified_mime_type.startsWith("image/") ? FileImage : FileText;
              const uploader = file.uploader_id === user?.id ? "You" : names.data?.get(file.uploader_id);
              return (
                <li className="flex items-center gap-3 px-3 py-3 sm:px-4" key={file.id}>
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent text-brand"><Icon aria-hidden="true" className="size-4.5" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium" title={file.original_name}>{file.original_name}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-13 text-muted-foreground">
                      <span>{kindOf(file.verified_mime_type)}, {fileSize(file.size_bytes)}</span>
                      <span aria-hidden="true">·</span>
                      {uploader && <><span>{uploader}</span><span aria-hidden="true">·</span></>}
                      <TimeAgo value={file.created_at} />
                    </p>
                  </div>
                  <Button
                    aria-label={`Download ${file.original_name}`}
                    className="shrink-0 max-sm:size-9 max-sm:px-0"
                    loading={busyFile === file.id}
                    onClick={() => void download(file)}
                    size="sm"
                    variant="outline"
                  >
                    {busyFile !== file.id && <Download aria-hidden="true" />}<span className="max-sm:sr-only">Download</span>
                  </Button>
                  {canDelete && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button aria-label={`More actions for ${file.original_name}`} className="shrink-0 text-subtle-foreground" disabled={deleteMutation.isPending} size="icon" variant="ghost"><MoreHorizontal aria-hidden="true" /></Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent>
                        <DropdownMenuItem onSelect={() => void requestDelete(file)} tone="danger"><Trash2 aria-hidden="true" />Delete file</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </li>
              );
            })}
          </List>
        )}
      </div>
    </div>
  );
}
