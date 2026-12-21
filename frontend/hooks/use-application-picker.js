import { useOnDemand } from "@/hooks/use-on-demand";
import { loadApplicationsAndTools, loadDatabaseCounts, loadSiteTypes } from "@/lib/api/database-extras";

// Everything a "used by" picker needs, requested when its dialog opens.
// `version` changes when databases change, so linked applications are counted again.
export function useApplicationPicker(version) {
  const sites = useOnDemand(loadApplicationsAndTools);
  const siteTypes = useOnDemand(loadSiteTypes);
  const counts = useOnDemand(loadDatabaseCounts, version);
  const load = () => [sites, siteTypes, counts].forEach((source) => source.load());

  return {
    sites,
    siteTypes,
    load,
    pickerProps: {
      applications: sites.data?.applications ?? [],
      applicationsPending: sites.pending || siteTypes.pending || counts.pending,
      applicationsFailed: sites.failed,
      onRetryApplications: load,
      databaseCounts: counts.data?.counts ?? null,
      databasesKnown: counts.data?.known ?? false,
      siteTypes: siteTypes.data ?? [],
    },
  };
}
