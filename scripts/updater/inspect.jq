# Narrow projection: neither the environment nor raw label values leave this filter.
def envval($name): [.Config.Env[]? | select(startswith($name+"=")) | ltrimstr($name+"=")][0];
def mount($path): [.Mounts[] | select(.Destination==$path and .Type=="bind" and .RW==true) | .Source][0];
select(length==1 and .[0].Id==$id) | .[0] |
.Config.Labels as $labels |
{id:.Id, project:$labels["com.docker.compose.project"], service:$labels["com.docker.compose.service"],
 file:$labels["com.docker.compose.project.config_files"], healthy:(.State.Running==true and .State.Health.Status=="healthy"),
 image:.Config.Image, imageId:.Image, commit:envval("ARGUS_COMMIT"), branch:envval("ARGUS_BRANCH"),
 version:envval("ARGUS_VERSION"),role:envval("ARGUS_PROCESS_ROLE"),
 data:mount("/app/data"), backups:mount("/app/backups"),
 nested:any(.Mounts[]; .Destination|test("^/app/(data|backups)/")),
 dbDefault:(envval("ARGUS_DB_PATH")=="/app/data/argus.db"),
 backupDefault:(envval("ARGUS_BACKUP_DIR")=="/app/backups"),
 keyPath:([.Mounts[]|select(.Type=="bind" and .RW==false and .Destination=="/run/secrets/argus_master_key")|.Source][0]),
 key:(if (envval("ARGUS_MASTER_KEY")//"")!="" then
        if (envval("ARGUS_MASTER_KEY_FILE")//"")!="" then "ambiguous" else "env" end
      elif envval("ARGUS_MASTER_KEY_FILE")=="/run/secrets/argus_master_key" then "file" else "missing" end)}
