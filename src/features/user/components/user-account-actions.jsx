"use client";

import { useState, useTransition } from "react";
import { Copy, KeyRound, Link2, Lock, LogOut, Mail, RefreshCw, ShieldCheck, ShieldOff, Unlock } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyDeleted, notifyError, notifySaved } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import {
  issuePasswordLinkAction,
  resetUserMfaAction,
  revokeUserSessionsAction,
  setTemporaryPasswordAction,
  setUserStatusAction,
} from "../actions/user-actions";
import { generatePassword } from "../lib/generate-password";

const CONFIRM_TEXT = {
  revoke: {
    title: (name) => `Sign ${name} out everywhere?`,
    body: "Every active session of this user is ended immediately. They can sign in again.",
    action: "Sign out",
  },
  mfa: {
    title: (name) => `Reset two-factor for ${name}?`,
    body: "Their authenticator and recovery codes are removed and every session is ended. At the next sign-in they set up two-factor again.",
    action: "Reset",
  },
  lock: {
    title: (name) => `Lock ${name}?`,
    body: "The user is signed out immediately and cannot sign in until an administrator unlocks the account.",
    action: "Lock",
  },
  disable: {
    title: (name) => `Disable ${name}?`,
    body: "The user is signed out immediately and cannot sign in until re-activated.",
    action: "Disable",
  },
};

export function UserAccountActions({ user, canManage, canRevoke, isSelf }) {
  const [confirm, setConfirm] = useState(null); // "revoke" | "mfa" | "lock" | "disable"
  const [error, setError] = useState(null);
  const [issuedLink, setIssuedLink] = useState(null); // shown once; never kept after the dialog closes
  const [copied, setCopied] = useState(false);
  const [tempPassword, setTempPassword] = useState(null); // null = dialog closed; never kept after it closes
  const [tempCopied, setTempCopied] = useState(false);
  const [pending, startTransition] = useTransition();

  async function copyText(text, onDone, what) {
    try {
      await navigator.clipboard.writeText(text);
      onDone(true);
    } catch {
      notifyError("Couldn't copy", `Select the ${what} and copy it by hand.`);
    }
  }

  const isActive = user.status === "ACTIVE";
  const isLocked = user.status === "LOCKED";

  function run(kind) {
    setError(null);
    startTransition(async () => {
      try {
        if (kind === "revoke") {
          await unwrapAction(revokeUserSessionsAction(user.id));
          notifyDeleted({ entity: "sessions", name: user.username, verb: "revoked" });
        } else if (kind === "link-email") {
          await unwrapAction(issuePasswordLinkAction(user.id, { sendEmail: true }));
          notifyDeleted({ entity: "set-password link", name: user.username, verb: "emailed" });
        } else if (kind === "link-copy") {
          setIssuedLink((await unwrapAction(issuePasswordLinkAction(user.id))).link);
        } else if (kind === "temp-password") {
          await unwrapAction(setTemporaryPasswordAction(user.id, tempPassword));
          notifySaved({ entity: "temporary password", name: user.username, isEdit: true });
          setTempPassword(null);
          setTempCopied(false);
        } else if (kind === "mfa") {
          await unwrapAction(resetUserMfaAction(user.id));
          notifyDeleted({ entity: "two-factor setup", name: user.username, verb: "reset" });
        } else if (kind === "lock") {
          await unwrapAction(setUserStatusAction(user.id, "LOCKED"));
          notifyDeleted({ entity: "user", name: user.username, verb: "locked" });
        } else if (kind === "disable") {
          await unwrapAction(setUserStatusAction(user.id, "DISABLED"));
          notifyDeleted({ entity: "user", name: user.username, verb: "disabled" });
        } else {
          await unwrapAction(setUserStatusAction(user.id, "ACTIVE"));
          notifySaved({ entity: "user", name: user.username, isEdit: true });
        }
        setConfirm(null);
      } catch (err) {
        const message = err?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't update user", message);
      }
    });
  }

  if (!canManage && !canRevoke) return null;

  const text = CONFIRM_TEXT[confirm] ?? CONFIRM_TEXT.disable;

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Account actions</CardTitle>
          <CardDescription>Sign-in, password and status controls for {user.username}.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2 [&>button]:w-full [&>button]:justify-start">
          {canRevoke && (
            <Button type="button" variant="outline" onClick={() => setConfirm("revoke")}>
              <LogOut />
              Sign out everywhere
            </Button>
          )}
          {canManage && !isSelf && (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setError(null);
                  setTempCopied(false);
                  setTempPassword(generatePassword());
                }}
                disabled={pending}
              >
                <KeyRound />
                Set temporary password
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => run("link-email")}
                disabled={!user.email || !isActive || pending}
              >
                <Mail />
                Email set-password link
              </Button>
              <Button type="button" variant="outline" onClick={() => run("link-copy")} disabled={!isActive || pending}>
                <Link2 />
                Show set-password link
              </Button>
              <Button type="button" variant="outline" onClick={() => setConfirm("mfa")}>
                <ShieldCheck />
                Reset two-factor
              </Button>
              {isActive && (
                <Button type="button" variant="outline" onClick={() => setConfirm("lock")}>
                  <Lock />
                  Lock
                </Button>
              )}
              {isLocked && (
                <Button type="button" variant="outline" onClick={() => run("activate")} disabled={pending}>
                  <Unlock />
                  Unlock
                </Button>
              )}
              {isActive || isLocked ? (
                <Button type="button" variant="destructive" onClick={() => setConfirm("disable")}>
                  <ShieldOff />
                  Disable
                </Button>
              ) : (
                <Button type="button" variant="outline" onClick={() => run("activate")} disabled={pending}>
                  <ShieldCheck />
                  Activate
                </Button>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <AlertDialog
        key={`confirm-${confirm}`}
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) {
            setConfirm(null);
            setError(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{text.title(user.username)}</AlertDialogTitle>
            <AlertDialogDescription>{text.body}</AlertDialogDescription>
          </AlertDialogHeader>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant={confirm === "disable" || confirm === "lock" ? "destructive" : "default"}
              disabled={pending}
              onClick={(event) => {
                event.preventDefault();
                run(confirm);
              }}
            >
              {pending ? "Working..." : text.action}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={tempPassword !== null}
        onOpenChange={(open) => {
          if (!open) {
            setTempPassword(null);
            setTempCopied(false);
            setError(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Temporary password for {user.username}</AlertDialogTitle>
            <AlertDialogDescription>
              Generate or type a password, copy it, then save. The user must change it at the next sign-in, and every
              session of this user ends. The password is not shown again after you save.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex gap-2">
            <Input
              value={tempPassword ?? ""}
              onChange={(event) => {
                setTempPassword(event.target.value);
                setTempCopied(false);
              }}
              aria-label="Temporary password"
              autoComplete="off"
              spellCheck={false}
              className="font-mono"
            />
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Generate password"
              onClick={() => {
                setTempPassword(generatePassword());
                setTempCopied(false);
              }}
            >
              <RefreshCw />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Copy password"
              onClick={() => copyText(tempPassword, setTempCopied, "password")}
            >
              <Copy />
            </Button>
          </div>
          {tempCopied && <p className="text-xs text-muted-foreground">Copied to the clipboard.</p>}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={pending || !tempPassword}
              onClick={(event) => {
                event.preventDefault();
                run("temp-password");
              }}
            >
              {pending ? "Saving..." : "Set password"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={issuedLink !== null}
        onOpenChange={(open) => {
          if (!open) {
            setIssuedLink(null);
            setCopied(false);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Set-password link for {user.username}</AlertDialogTitle>
            <AlertDialogDescription>
              Give this link to the user. It works once, expires soon, and is not shown again. Any earlier link for this
              user no longer works.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Input readOnly value={issuedLink ?? ""} aria-label="Set-password link" onFocus={(event) => event.target.select()} />
          <AlertDialogFooter>
            <AlertDialogCancel>Close</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                copyText(issuedLink, setCopied, "link");
              }}
            >
              {copied ? "Copied" : "Copy link"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
