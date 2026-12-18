"use client";

import { useEffect, useState } from "react";
import { ROW_ICON } from "@/components/data-table/row-actions";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Database, KeyRound, Loader2, MoreHorizontal, Plus, Trash2 } from "lucide-react";
import {
  createDockerDatabase,
  deleteDockerDatabase,
  getDockerDatabaseCredentials,
} from "@/lib/api/docker";
import { dockerDatabaseCredentialsSchema, dockerDatabaseFormSchema } from "@/lib/schemas/docker";
import { apiMessage } from "@/lib/api/error-message";
import { handleValidationError } from "@/lib/api/handle-validation-error";
import { useRefresh } from "@/hooks/use-refresh";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { CopyButton } from "@/components/ui/copy-button";
import { DataTable } from "@/components/ui/data-table";
import { FormModal } from "@/components/ui/form-modal";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/password-input";
import { TypeToConfirm } from "@/components/ui/type-to-confirm";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { CardFactCells, CardList, CardListItem } from "@/components/data-table/card-list";
import { EmptyState } from "@/components/data-table/empty-state";
import { ListSection } from "@/components/docker/docker-resources-panel";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

// A Select can't hold an empty value; "no network" is this.
const NO_NETWORK = "__none";

// Database containers on a Docker server (GET /docker/databases), matching Central's Docker page.
// Create, Show passwords and Delete need Docker manage; without it they are hidden, not greyed.
export function DockerDatabasesPanel({ databases, engines, networks, limits, canManage }) {
  const t = useTranslations("docker.databases");
  const [adding, setAdding] = useState(false);
  const [secrets, setSecrets] = useState(null);
  const [removing, setRemoving] = useState(null);

  const createButton = canManage ? (
    <Button onClick={() => setAdding(true)}>
      <Plus className="size-4" />
      {t("createAction")}
    </Button>
  ) : null;

  const rowMenu = (database) =>
    canManage ? (
      <RowMenu
        database={database}
        onPasswords={() => setSecrets(database)}
        onRemove={() => setRemoving(database)}
      />
    ) : null;

  const columns = [
    {
      id: "name",
      header: t("name"),
      meta: { className: "w-[32%]" },
      cell: ({ row }) => <DatabaseName database={row.original} />,
    },
    {
      id: "engine",
      header: t("engine"),
      cell: ({ row }) => <EngineBadge database={row.original} />,
    },
    {
      id: "internal",
      header: t("fromContainers"),
      cell: ({ row }) => <InternalAddress database={row.original} />,
    },
    {
      id: "host",
      header: t("fromServer"),
      cell: ({ row }) => <HostAddress database={row.original} />,
    },
    ...(canManage
      ? [
          {
            id: "actions",
            header: () => <span className="sr-only">{t("actions")}</span>,
            meta: { className: "w-12 text-right" },
            cell: ({ row }) => rowMenu(row.original),
          },
        ]
      : []),
  ];

  return (
    <>
      <ListSection
        icon={Database}
        title={t("title")}
        count={databases.length}
        description={t("hint")}
        action={databases.length > 0 ? createButton : null}
      >
        {databases.length === 0 ? (
          <EmptyState
            icon={Database}
            title={t("empty")}
            description={t("emptyBody")}
            action={createButton}
          />
        ) : (
          <div className="@container">
            <div className="hidden lg:block [&_table]:min-w-[54rem]">
              <DataTable bare roomy columns={columns} data={databases} rowId={(database) => String(database.id)} />
            </div>
            <CardList className="sm:grid-cols-1 lg:hidden">
              {databases.map((database) => (
                <CardListItem key={database.id}>
                  <div className="flex items-start justify-between gap-3">
                    <DatabaseName database={database} withEngine />
                    {rowMenu(database)}
                  </div>
                  <CardFactCells
                    items={[
                      { key: "internal", label: t("fromContainers"), children: <InternalAddress database={database} /> },
                      { key: "host", label: t("fromServer"), children: <HostAddress database={database} /> },
                    ]}
                  />
                </CardListItem>
              ))}
            </CardList>
          </div>
        )}
      </ListSection>

      {adding ? (
        <CreateDatabaseDialog
          engines={engines}
          networks={networks}
          limits={limits}
          onClose={() => setAdding(false)}
        />
      ) : null}
      {secrets ? <PasswordsDialog database={secrets} onClose={() => setSecrets(null)} /> : null}
      <RemoveDatabaseDialog database={removing} onClose={() => setRemoving(null)} />
    </>
  );
}

function RowMenu({ database, onPasswords, onRemove }) {
  const t = useTranslations("docker.databases");
  const label = t("actionsAria", { name: database.name });
  return (
    <div className="text-right">
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className={ROW_ICON} aria-label={label}>
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem onSelect={onPasswords}>
            <KeyRound className="size-4" />
            {t("showPasswords")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={onRemove}>
            <Trash2 className="size-4" />
            {t("remove")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

// On a card the engine sits under the name with the image ("PostgreSQL 18 · postgres:18-alpine"),
// instead of a row of its own; the table keeps its Engine column.
function DatabaseName({ database, withEngine = false }) {
  const t = useTranslations("docker.databases");
  const engine = [database.engine_label || database.engine, database.version].filter(Boolean).join(" ");
  return (
    <div className="min-w-0">
      <p className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-sm font-medium break-all">{database.name}</span>
        {database.running === false ? (
          <Badge variant="destructive" className="font-normal">{t("stopped")}</Badge>
        ) : null}
      </p>
      {withEngine || database.image ? (
        <p className="mt-0.5 text-xs break-all text-muted-foreground">
          {withEngine && engine ? <span className="font-medium text-foreground">{engine}</span> : null}
          {withEngine && engine && database.image ? " · " : null}
          {database.image ? <span className="font-mono">{database.image}</span> : null}
        </p>
      ) : null}
    </div>
  );
}

function EngineBadge({ database }) {
  return (
    <Badge variant="outline" className="font-normal">
      {[database.engine_label || database.engine, database.version].filter(Boolean).join(" ")}
    </Badge>
  );
}

// From a container on the same network: host:port, then the network.
function InternalAddress({ database }) {
  const t = useTranslations("docker.databases");
  if (!database.internal_host) return <span className="text-muted-foreground">—</span>;
  const address = database.internal_port
    ? `${database.internal_host}:${database.internal_port}`
    : database.internal_host;
  return (
    <div className="min-w-0">
      <span className="flex items-center gap-1">
        <code className="font-mono text-xs break-all">{address}</code>
        <CopyButton value={address} label={t("copyAddress")} className="size-6" />
      </span>
      <p className="mt-0.5 text-xs text-muted-foreground">
        {database.network ? t("onNetwork", { network: database.network }) : t("noNetwork")}
      </p>
    </div>
  );
}

// From the server itself only: its published port on loopback.
function HostAddress({ database }) {
  const t = useTranslations("docker.databases");
  if (!database.host_port) return <span className="text-muted-foreground">—</span>;
  const address = `127.0.0.1:${database.host_port}`;
  return (
    <span className="flex items-center gap-1">
      <code className="font-mono text-xs">{address}</code>
      <CopyButton value={address} label={t("copyAddress")} className="size-6" />
    </span>
  );
}

function CreateDatabaseDialog({ engines, networks, limits, onClose }) {
  const t = useTranslations("docker.databases");
  const tc = useTranslations("common");
  const { refreshAndWait } = useRefresh();
  const first = engines[0] ?? null;
  const form = useForm({
    resolver: zodResolver(dockerDatabaseFormSchema),
    defaultValues: {
      name: "",
      engine: first?.name ?? "",
      version: first?.versions[0] ?? "",
      docker_network: NO_NETWORK,
      cpu_limit: "",
      memory_limit: "",
    },
  });
  const busy = form.formState.isSubmitting;
  const engineName = useWatch({ control: form.control, name: "engine" });
  const versions = engines.find((engine) => engine.name === engineName)?.versions ?? [];
  // An application's private network belongs to that application; the API refuses them too.
  const joinable = networks.filter((network) => !network.built_in && !network.application_id);

  async function onSubmit(values) {
    try {
      const response = await createDockerDatabase({
        name: values.name.trim(),
        engine: values.engine,
        version: values.version,
        ...(values.docker_network !== NO_NETWORK ? { docker_network: values.docker_network } : {}),
        ...(values.cpu_limit ? { cpu_limit: values.cpu_limit.trim() } : {}),
        ...(values.memory_limit ? { memory_limit: values.memory_limit.trim() } : {}),
      });
      await refreshAndWait();
      if (response.status === 202) toast.info(response.data?.message || t("creating"));
      else toast.success(t("created", { name: values.name.trim() }));
      onClose();
    } catch (error) {
      handleValidationError(error, form, { fallback: t("createFailed") });
    }
  }

  const select = (name, label, options, { required = true, hint, onPick } = {}) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel required={required}>{label}</FormLabel>
          <Select
            value={field.value}
            onValueChange={(value) => {
              // The Select sends "" while its options change (a new engine's versions).
              if (!value || value === field.value) return;
              field.onChange(value);
              onPick?.(value);
            }}
            disabled={busy}
          >
            <FormControl>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
            </FormControl>
            <SelectContent position="popper" className="max-h-72">
              {options.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {hint ? <FormDescription>{hint}</FormDescription> : null}
          <FormMessage />
        </FormItem>
      )}
    />
  );

  const text = (name, { label, placeholder, hint, required = false, autoFocus = false }) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel required={required}>{label}</FormLabel>
          <FormControl>
            <Input
              {...field}
              placeholder={placeholder}
              autoComplete="off"
              spellCheck={false}
              autoFocus={autoFocus}
              disabled={busy}
              className="font-mono text-sm"
            />
          </FormControl>
          {hint ? <FormDescription>{hint}</FormDescription> : null}
          <FormMessage />
        </FormItem>
      )}
    />
  );

  return (
    <Form {...form}>
      <FormModal
        open
        onOpenChange={(next) => !next && !busy && onClose()}
        icon={Database}
        title={t("createAction")}
        description={t("hint")}
        asForm
        onSubmit={form.handleSubmit(onSubmit)}
        footer={
          <>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
              {busy ? t("creating") : t("createAction")}
            </Button>
          </>
        }
      >
        {text("name", {
          label: t("name"),
          placeholder: t("placeholder"),
          hint: t("nameHint"),
          required: true,
          autoFocus: true,
        })}
        <div className="grid gap-4 sm:grid-cols-2">
          {select(
            "engine",
            t("engine"),
            engines.map((engine) => ({ value: engine.name, label: engine.label || engine.name })),
            {
              // A version of the old engine means nothing for the new one.
              onPick: (value) =>
                form.setValue("version", engines.find((engine) => engine.name === value)?.versions[0] ?? ""),
            },
          )}
          {select("version", t("version"), versions.map((version) => ({ value: version, label: version })))}
        </div>
        {select(
          "docker_network",
          t("network"),
          [
            { value: NO_NETWORK, label: t("noNetworkOption") },
            ...joinable.map((network) => ({ value: network.name, label: network.name })),
          ],
          { required: false, hint: t("networkHint") },
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          {text("cpu_limit", {
            label: t("cpuLimit"),
            placeholder: "0.5",
            hint: limits?.cpus ? t("cpuHint", { cpus: limits.cpus }) : null,
          })}
          {text("memory_limit", {
            label: t("memoryLimit"),
            placeholder: limits?.defaultDbMemory ?? "512m",
            hint: t("memoryHint", { memory: limits?.defaultDbMemory ?? "512m" }),
          })}
        </div>
        {busy ? (
          <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" />
            {t("creatingHint")}
          </p>
        ) : null}
      </FormModal>
    </Form>
  );
}

// Read from the server each time it opens (the server logs each read), hidden until the eye.
function PasswordsDialog({ database, onClose }) {
  const t = useTranslations("docker.databases");
  const [state, setState] = useState({ status: "loading" });

  useEffect(() => {
    let live = true;
    getDockerDatabaseCredentials(database.id)
      .then(({ data }) => {
        const parsed = dockerDatabaseCredentialsSchema.safeParse(data);
        if (live) setState(parsed.success ? { status: "ready", data: parsed.data.credentials } : { status: "failed", message: t("passwordsFailed") });
      })
      .catch((error) => live && setState({ status: "failed", message: apiMessage(error, t("passwordsFailed")) }));
    return () => {
      live = false;
    };
  }, [database.id, t]);

  const plain = (key, label, value) =>
    value ? (
      <div className="space-y-2">
        <Label htmlFor={`docker-db-${key}`}>{label}</Label>
        <div className="flex items-center gap-1">
          <Input id={`docker-db-${key}`} readOnly value={value} className="font-mono text-sm" />
          <CopyButton value={value} label={t("copyValue", { what: label })} />
        </div>
      </div>
    ) : null;

  const secret = (key, label) => {
    const value = state.data?.[key];
    if (!value) return null;
    return (
      <div className="space-y-2">
        <Label htmlFor={`docker-db-${key}`}>{label}</Label>
        <div className="flex items-center gap-1">
          <div className="min-w-0 flex-1">
            <PasswordInput id={`docker-db-${key}`} readOnly value={value} className="font-mono text-sm" autoComplete="off" />
          </div>
          <CopyButton value={value} label={t("copyValue", { what: label })} />
        </div>
      </div>
    );
  };

  return (
    <FormModal
      open
      onOpenChange={(next) => !next && onClose()}
      icon={KeyRound}
      title={t("passwordsTitle", { name: database.name })}
      description={t("passwordsBody")}
      footer={
        <Button type="button" variant="outline" onClick={onClose}>
          {t("close")}
        </Button>
      }
    >
      {plain("username", t("username"), database.username)}
      {plain("database", t("databaseName"), database.database)}
      {state.status === "ready" ? (
        <>
          {secret("password", t("password"))}
          {secret("root_password", t("rootPassword"))}
        </>
      ) : state.status === "failed" ? (
        <p role="alert" className="text-sm text-destructive">{state.message}</p>
      ) : (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          {t("passwordsLoading")}
        </p>
      )}
    </FormModal>
  );
}

// The container goes; its data (volume) and image stay unless ticked. Type the name to confirm.
function RemoveDatabaseDialog({ database, onClose }) {
  const t = useTranslations("docker.databases");
  const { refreshAndWait } = useRefresh();
  const [pending, setPending] = useState(false);
  const [removeData, setRemoveData] = useState(false);
  const [removeImage, setRemoveImage] = useState(false);
  const [confirm, setConfirm] = useState("");
  const name = database?.name ?? "";

  function close() {
    if (pending) return;
    setRemoveData(false);
    setRemoveImage(false);
    setConfirm("");
    onClose();
  }

  async function remove() {
    if (!database || confirm.trim() !== name) return;
    setPending(true);
    try {
      const { data, status } = await deleteDockerDatabase(database.id, { removeData, removeImage });
      await refreshAndWait();
      if (status === 202) toast.info(data?.message || t("deleting"));
      else
        toast.success(
          data?.image?.removed === true
            ? t("removedWithImage", { name, image: data.image.name })
            : t("removed", { name }),
        );
      // The image was kept: the API says why, in the reader's language.
      if (data?.warning) toast.warning(data.warning, { duration: 15000 });
      setPending(false);
      close();
    } catch (error) {
      setPending(false);
      toast.error(apiMessage(error, t("removeFailed")));
    }
  }

  const option = (id, checked, onChange, label, hint) => (
    <div className="flex items-start gap-3 rounded-lg border bg-muted/40 p-3">
      <Checkbox id={id} checked={checked} disabled={pending} onCheckedChange={(value) => onChange(value === true)} className="mt-0.5" />
      <div className="space-y-1">
        <Label htmlFor={id} className="text-sm font-medium">{label}</Label>
        <p className="text-xs leading-5 text-muted-foreground">{hint}</p>
      </div>
    </div>
  );

  return (
    <ConfirmDialog
      open={database != null}
      onOpenChange={(open) => !open && close()}
      icon={Trash2}
      tone="destructive"
      title={t("removeTitle", { name })}
      description={t("removeBody")}
      confirmLabel={pending ? t("deleting") : t("remove")}
      confirmVariant="destructive"
      confirmDisabled={confirm.trim() !== name}
      pending={pending}
      onConfirm={remove}
    >
      <div className="space-y-4">
        {option("docker-db-remove-data", removeData, setRemoveData, t("removeData"), t("removeDataHint"))}
        {option("docker-db-remove-image", removeImage, setRemoveImage, t("removeImage"), t("removeImageHint"))}
        <TypeToConfirm
          id="docker-db-remove-confirm"
          value={name}
          copyLabel={t("copyName")}
          confirm={confirm}
          onChange={setConfirm}
          disabled={pending}
        />
      </div>
    </ConfirmDialog>
  );
}
