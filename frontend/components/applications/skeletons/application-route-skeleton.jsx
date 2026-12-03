"use client";

import { usePathname } from "next/navigation";
import { ApplicationDashboardSkeleton } from "@/components/applications/skeletons/application-dashboard-skeleton";
import BackupsSkeleton from "@/app/(app)/applications/[application]/backups/loading";
import BotBlockerSkeleton from "@/app/(app)/applications/[application]/bot-blocker/loading";
import CloneSkeleton from "@/app/(app)/applications/[application]/clone/loading";
import ComposeSkeleton from "@/app/(app)/applications/[application]/compose/loading";
import ContainerSkeleton from "@/app/(app)/applications/[application]/container/loading";
import DeploymentSkeleton from "@/app/(app)/applications/[application]/deployment/loading";
import DomainsSkeleton from "@/app/(app)/applications/[application]/domains/loading";
import EnvironmentSkeleton from "@/app/(app)/applications/[application]/environment/loading";
import Fail2banSkeleton from "@/app/(app)/applications/[application]/fail2ban/loading";
import FilesSkeleton from "@/app/(app)/applications/[application]/files/loading";
import FirewallSkeleton from "@/app/(app)/applications/[application]/firewall/loading";
import LogsSkeleton from "@/app/(app)/applications/[application]/logs/loading";
import PhpSkeleton from "@/app/(app)/applications/[application]/php/loading";
import SecuritySkeleton from "@/app/(app)/applications/[application]/security/loading";
import StagingSkeleton from "@/app/(app)/applications/[application]/staging/loading";
import WebConfigSkeleton from "@/app/(app)/applications/[application]/web-config/loading";
import WorkersSkeleton from "@/app/(app)/applications/[application]/workers/loading";

const BY_SECTION = {
  "backups": BackupsSkeleton,
  "bot-blocker": BotBlockerSkeleton,
  "clone": CloneSkeleton,
  "compose": ComposeSkeleton,
  "container": ContainerSkeleton,
  "deployment": DeploymentSkeleton,
  "domains": DomainsSkeleton,
  "environment": EnvironmentSkeleton,
  "fail2ban": Fail2banSkeleton,
  "files": FilesSkeleton,
  "firewall": FirewallSkeleton,
  "logs": LogsSkeleton,
  "php": PhpSkeleton,
  "security": SecuritySkeleton,
  "staging": StagingSkeleton,
  "web-config": WebConfigSkeleton,
  "workers": WorkersSkeleton,
};

export function ApplicationRouteSkeleton({ fallback = null }) {
  const pathname = usePathname() ?? "";
  const match = pathname.match(/^\/applications\/(\d+)(?:\/([^/]+))?/);
  if (!match) return fallback;
  if (!match[2]) return <ApplicationDashboardSkeleton />;
  const Section = BY_SECTION[match[2]];
  return Section ? <Section /> : fallback;
}
