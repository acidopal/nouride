import { createFileRoute } from "@tanstack/react-router";
import LicensePage from "@/modules/license/index.page";

export const Route = createFileRoute("/license")({ component: LicensePage });
