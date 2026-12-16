import Link from "@/components/ui/app-link";
import { Database } from "lucide-react";
import { Button } from "@/components/ui/button";

export function DockerDatabasesLink({ label }) {
  return (
    <Button asChild>
      <Link href="/docker?tab=databases">
        <Database className="size-4" />
        {label}
      </Link>
    </Button>
  );
}
