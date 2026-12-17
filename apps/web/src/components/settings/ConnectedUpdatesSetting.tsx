import { useGT } from "gt-react";
import { useEffect, useState } from "react";
import { Switch } from "../ui/switch";
import { SettingsRow } from "./settingsLayout";

export function ConnectedUpdatesSetting({
  bridge = window.desktopBridge,
}: {
  bridge?: Pick<NonNullable<Window["desktopBridge"]>, "connectedUpdates"> | undefined;
}) {
  const gt = useGT();
  const [error, setError] = useState<"read" | "save" | null>(null);
  const [saving, setSaving] = useState(false);
  const [allowed, setAllowed] = useState<boolean | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Read the desktop-owned preference through IPC.
  useEffect(() => {
    void bridge
      ?.connectedUpdates?.()
      .then(setAllowed)
      .catch(() => setError("read"));
  }, [bridge]);
  return (
    <SettingsRow
      title={gt`Allow connected controllers to install updates on this desktop`}
      description={
        error === "read"
          ? gt`Could not read the desktop update preference.`
          : error === "save"
            ? gt`Could not save the desktop update preference.`
            : gt`Connected controllers with full access can update this desktop. Running threads continue after the restart.`
      }
      control={
        <Switch
          checked={allowed === true}
          disabled={allowed === null || saving}
          onCheckedChange={(enabled) => {
            setSaving(true);
            setError(null);
            void bridge
              ?.connectedUpdates?.(enabled)
              .then(setAllowed)
              .catch(() => setError("save"))
              .finally(() => setSaving(false));
          }}
        />
      }
    />
  );
}
