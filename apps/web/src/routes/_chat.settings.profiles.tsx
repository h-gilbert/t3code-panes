import { createFileRoute } from "@tanstack/react-router";
import { ProfilesSettings } from "../components/settings/ProfilesSettings";

export const Route = createFileRoute("/_chat/settings/profiles")({
  component: ProfilesSettings,
});
