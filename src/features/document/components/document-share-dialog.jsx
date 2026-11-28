"use client";

import { useState, useTransition } from "react";
import { Send } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { searchShareRecipientsAction, sendDocumentLinkAction } from "../actions/document-share-actions";

const LABEL = { EMAIL: "E-mail", WHATSAPP: "WhatsApp" };

// Sends a LINK to the document (number and title, never the file) to another user. The server decides who may be chosen
// and what is allowed; `channels` only lists what this user holds, so a button the user may not use is not offered.
export function DocumentShareDialog({ documentId, channels }) {
  const online = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const [channel, setChannel] = useState(channels[0]);
  const [q, setQ] = useState("");
  const [found, setFound] = useState(null);
  const [chosen, setChosen] = useState(null);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);
  const [pending, startTransition] = useTransition();

  if (channels.length === 0) return null;

  function search(event) {
    event.preventDefault();
    setError(null);
    setChosen(null);
    startTransition(async () => {
      try {
        setFound(await unwrapAction(searchShareRecipientsAction({ documentId, channel, q })));
      } catch (err) {
        setError(err.message);
      }
    });
  }

  function send() {
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(sendDocumentLinkAction({ documentId, recipientUserId: chosen.id, channel }));
        setDone(true);
      } catch (err) {
        setError(err.message);
        notifyError("Couldn't send the link", err.message);
      }
    });
  }

  function reset(next) {
    setOpen(next);
    if (!next) {
      setQ("");
      setFound(null);
      setChosen(null);
      setError(null);
      setDone(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={reset}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm"><Send aria-hidden /> Send link</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Send a link to this document</DialogTitle>
          <DialogDescription>The message has the document number, title and a link. The file is not sent; the person must sign in and unlock Documents to open it.</DialogDescription>
        </DialogHeader>
        {done ? (
          <p role="status" className="text-sm">Sent to {chosen?.name} by {LABEL[channel]}.</p>
        ) : (
          <div className="flex flex-col gap-3">
            <Field>
              <FieldLabel>Send by</FieldLabel>
              <Select value={channel} onValueChange={(value) => { setChannel(value); setFound(null); setChosen(null); }}>
                <SelectTrigger aria-label="Send by"><SelectValue /></SelectTrigger>
                <SelectContent>{channels.map((c) => <SelectItem key={c} value={c}>{LABEL[c]}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <form onSubmit={search} className="flex items-end gap-2">
              <Field className="flex-1">
                <FieldLabel htmlFor="share-q">Find a person</FieldLabel>
                <Input id="share-q" value={q} onChange={(e) => setQ(e.target.value)} maxLength={60} autoComplete="off" />
              </Field>
              <Button type="submit" variant="outline" disabled={pending || !online}>Search</Button>
            </form>
            {found && found.length === 0 && <p className="text-sm text-muted-foreground">No one who can open this document and has a {channel === "EMAIL" ? "e-mail address" : "mobile number"} matches.</p>}
            {found && found.length > 0 && (
              <ul className="flex max-h-48 flex-col gap-1 overflow-auto" aria-label="People">
                {found.map((person) => (
                  <li key={person.id}>
                    <Button type="button" variant={chosen?.id === person.id ? "default" : "ghost"} className="w-full justify-start" onClick={() => setChosen(person)}>
                      {person.name} <span className="text-xs opacity-70">({person.username})</span>
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {error && <FieldError>{error}</FieldError>}
            <Button type="button" onClick={send} disabled={!chosen || pending || !online}>{pending ? "Sending…" : "Send link"}</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
