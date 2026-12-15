import { useEffect, useState, type ReactNode } from "react";
import { nexus } from "../lib/api";

/**
 * Autofill and save-login prompts.
 *
 * Shows only when a login form was detected. On a fill prompt the vault already
 * holds a matching credential; on a save prompt it does not, and a login has
 * just been submitted.
 *
 * A save prompt never carries the password. It names a host and a username;
 * the secret stays in the main process until the user presses Save.
 */

type Offer = { offerId: string; origin: string; username: string };
type SaveOffer = { offerId: string; origin: string; username: string };

export function AutofillBar() {
  const [offer, setOffer] = useState<Offer | null>(null);
  const [save, setSave] = useState<SaveOffer | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const off = nexus.events.on("page:onAutofillOffer", (o: Offer) => {
      // A newer offer supersedes an older one.
      setOffer(o);
    });

    const offFilled = nexus.events.on("page:onAutofillFilled", () => {
      setOffer(null);
      setSave(null);
    });

    const offSave = nexus.events.on("page:onSaveOffer", (o: SaveOffer) => {
      setSave(o);
    });

    return () => {
      off();
      offFilled();
      offSave();
    };
  }, []);

  // Both prompts are scoped to one page; navigating away must clear them.
  useEffect(() => {
    const off = nexus.events.on("tabs:onUpdated", () => {
      setOffer(null);
      setSave(null);
    });
    return off;
  }, []);

  const dismiss = (): void => {
    setOffer(null);
    setSave(null);
    void nexus.autofill.dismiss({ offerId: "" }).catch(() => {});
  };

  // A save prompt outranks a fill prompt: the user has already signed in.
  if (save) {
    return (
      <Bar>
        <Glyph>{save.origin.charAt(0).toUpperCase()}</Glyph>
        <Blurb
          title={`Save this sign-in for ${save.origin}`}
          detail={
            save.username
              ? `Save ${save.username} to the Nexus vault`
              : "Save this sign-in to the Nexus vault"
          }
        />
        <Actions>
          <Ghost onClick={dismiss}>Not now</Ghost>
          <Primary
            busy={busy}
            idle="Save"
            onClick={async () => {
              setBusy(true);
              try {
                await nexus.autofill.save({ offerId: save.offerId });
                setSave(null);
              } finally {
                setBusy(false);
              }
            }}
          />
        </Actions>
      </Bar>
    );
  }

  if (!offer) return null;

  return (
    <Bar>
      <Glyph>{offer.origin.charAt(0).toUpperCase()}</Glyph>
      <Blurb
        title={`Sign in to ${offer.origin}`}
        detail={`Fill ${offer.username || "your saved username"} from the Nexus vault`}
      />
      <Actions>
        <Ghost onClick={dismiss}>Not now</Ghost>
        <Primary
          busy={busy}
          idle="Fill"
          onClick={async () => {
            setBusy(true);
            try {
              await nexus.autofill.accept({ offerId: offer.offerId });
              setOffer(null);
            } finally {
              setBusy(false);
            }
          }}
        />
      </Actions>
    </Bar>
  );
}

function Bar({ children }: { children: ReactNode }) {
  return (
    <div
      className="nx-nodrag pointer-events-none absolute inset-x-0 top-0 z-[110] flex justify-center p-3"
      role="status"
      aria-live="polite"
    >
      <div className="nx-glass nx-wire-corners pointer-events-auto flex items-center gap-3 px-4 py-2.5">
        {children}
      </div>
    </div>
  );
}

function Glyph({ children }: { children: ReactNode }) {
  return (
    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-accent/12 text-[12px] font-bold text-accent">
      {children}
    </span>
  );
}

function Blurb({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="min-w-0">
      <p className="truncate text-[12px] font-semibold">{title}</p>
      <p className="truncate text-[10.5px] text-fg-muted">{detail}</p>
    </div>
  );
}

function Actions({ children }: { children: ReactNode }) {
  return <div className="flex shrink-0 items-center gap-1.5">{children}</div>;
}

function Ghost({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button onClick={onClick} className="nx-btn nx-btn-ghost px-2 py-1.5 text-[11.5px]">
      {children}
    </button>
  );
}

function Primary({
  onClick,
  busy,
  idle,
}: {
  onClick: () => void;
  busy: boolean;
  idle: string;
}) {
  return (
    <button
      disabled={busy}
      onClick={onClick}
      className="nx-btn nx-btn-primary px-3 py-1.5 text-[11.5px] disabled:opacity-60"
    >
      {busy ? `${idle.replace(/e?$/, "")}…` : idle}
    </button>
  );
}