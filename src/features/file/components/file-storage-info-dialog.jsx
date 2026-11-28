import { MasterInfoDialog } from "@/components/common/master-info-dialog";

export function FileStorageInfoDialog() {
  return (
    <MasterInfoDialog
      title="File storage"
      whatIsIt="Where Ahanex keeps uploaded files: on a separate storage server, encrypted, and only after a virus scan."
      whatItsFor="Confirm the storage server, the virus scanner and the encryption key work; set where files are kept; switch viewing, downloading and deleting on or off for everyone; and try a real upload. Files are never reachable by a web address; every open and download asks the server first and is recorded. PDFs open in a viewer with no save or print buttons, and view-only files cannot be downloaded at all."
      example={<span className="font-mono">Upload → type check → virus scan → encrypt → storage server</span>}
    />
  );
}
