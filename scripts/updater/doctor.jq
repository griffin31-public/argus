# This is a local observation, not approval to change the installation.
def stable: (. // "") | test("^v[0-9]+[.][0-9]+[.][0-9]+$");
def reason($condition;$name): if $condition then $name else empty end;
[$rows[]|select(.service=="argus")] as $apps |
[$rows[]|select(.service=="argus-worker")] as $workers |
$apps[0] as $web |
(all($rows[];.backups==$backups and .backupDefault) and $web!=null) as $persistent |
[reason($mode!="stock";"manual"),
 reason($dirty;"dirty-tree"),
 reason(($apps|length)!=1 or any($rows[]; .project!=$config.project or .file!=$file or
    (.service!="argus" and .service!="argus-worker")); "identity"),
 reason($web.role!=$config.role or ($config.role!="all" and $config.role!="web") or
   ($workers|length)!=(if $config.role=="web" then 1 else 0 end) or any($workers[];.role!="worker");"topology"),
 reason(any($rows[];.healthy!=true);"health"),
 reason(($imageId|test("^sha256:[a-f0-9]{64}$")|not) or any($rows[];.imageId!=$imageId or .image!=$config.image);"image"),
 reason(($paths|not) or any($rows[];.nested or .data!=$data or (.dbDefault|not));"paths"),
 reason($db|not;"database"),
 reason($persistent|not;"backups"),
 reason(($key|not) or any($rows[];.key!="file" or .keyPath!=$config.keyFile);"key"),
 reason(($commit|test("^[a-f0-9]{40}$")|not) or any($rows[];.commit!=$commit or
    (.branch!="HEAD" and .branch!="main" and (.branch|stable|not)) or
    (.version|stable|not) or .version!=$web.version);"metadata"),
 reason($config.pull!="never";"pull"),
 reason($registered!=true or $active!=true;"registration")] as $bad |
{$mode,project:$config.project,serviceId:$web.id,workerId:$workers[0].id,imageId:$web.imageId,
 runningCommit:$web.commit,branch:$web.branch,version:$web.version,role:$web.role,
 dataPath:$web.data,backupPath:$web.backups,keySource:$web.key,rendezvous:($data+"/update"),
 healthy:($web.healthy==true and all($workers[];.healthy)),legacyNameCollision:$collision,backupPersistent:$persistent,
 $unit,$registered,$active,upstreamCurrent:null,cliEligible:($bad-["registration"]|length==0),eligible:($bad|length==0),blockers:$bad}
