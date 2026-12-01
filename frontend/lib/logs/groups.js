import { Globe, Database, Code2, Server, ShieldCheck, Cog, MemoryStick, Clock, Workflow } from "lucide-react";

export const GROUP_META = {
  web: { icon: Globe },
  database: { icon: Database },
  php: { icon: Code2 },
  cache: { icon: MemoryStick },
  system: { icon: Server },
  security: { icon: ShieldCheck },
  daemon: { icon: Cog },
  cronjob: { icon: Clock },
  worker: { icon: Workflow },
};

export const FALLBACK_GROUP = { icon: Server };
