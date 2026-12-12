# octoVerse studio bridge: reports this Mac's studio work to the GVNG's web
# octoVerse (verse.octogvng.com). Outbound HTTPS only, nothing is opened on
# this Mac. Audio never leaves pCloud: only share links and metadata travel.
#
# Loaded by server.pl. Web side contract: web/BRIDGE.md.
#
#  - server.pl calls bridge_enqueue_*() when a session starts / changes, a
#    beat is preserved or bounces are delivered. Those only write a small
#    JSON file into the queue folder, so the studio app never waits on the web.
#  - A child process (bridge_start_worker) sends a heartbeat every 30 s,
#    answers Octo's studio questions and empties the queue.
#  - Credentials (an Access service token) live in web-bridge.json, mode 0600,
#    in this Mac's data folder. They are never logged, never put on a command
#    line (curl reads them from a 0600 config file) and never sent to the UI.
use strict;
use warnings;
use JSON::PP;
use File::Spec;
use File::Basename qw(basename dirname);
use File::Path qw(make_path);
use POSIX qw(strftime);
use Sys::Hostname qw(hostname);

my %BR;    # set by bridge_init
my $bjson = JSON::PP->new->utf8->canonical;
my $BRIDGE_INTERVAL = 30;
my $DEFAULT_WEB_URL = 'https://verse.octogvng.com';
my $EXT_RE = qr/^[A-Za-z0-9._:-]{1,120}$/;

sub bridge_init {
  %BR = @_;
  # data_dir, app_version, pcloud_root (coderef), tracked_sessions_file
  make_path(bridge_queue_dir()) unless -d bridge_queue_dir();
}

sub bridge_now { strftime('%Y-%m-%dT%H:%M:%SZ', gmtime(time)) }
sub bridge_queue_dir { File::Spec->catdir($BR{data_dir}, 'web-bridge-queue') }
sub bridge_failed_dir { File::Spec->catdir(bridge_queue_dir(), 'failed') }
sub bridge_config_file { File::Spec->catfile($BR{data_dir}, 'web-bridge.json') }
sub bridge_status_file { File::Spec->catfile($BR{data_dir}, 'web-bridge-status.json') }

sub bridge_read_json {
  my ($path, $fallback) = @_;
  return $fallback unless -f $path && open(my $f, '<:raw', $path);
  local $/;
  my $d = eval { $bjson->decode(<$f>) };
  close $f;
  return defined $d ? $d : $fallback;
}

sub bridge_write_json {
  my ($path, $data) = @_;
  my $tmp = "$path.tmp$$";
  open my $f, '>:raw', $tmp or die "Could not write $path: $!";
  chmod 0600, $tmp;
  print {$f} JSON::PP->new->utf8->canonical->pretty->encode($data);
  close $f;
  rename $tmp, $path or die "Could not save $path: $!";
}

# ---------- configuration ----------

# Environment wins over the settings file (for launch agents / tests).
# How deliveries / beats get their pCloud share link:
#   web    - the Mac sends the file's pCloud path; octoVerse web (pCloud
#            connected there by an admin) makes the link. Default.
#   auto   - this Mac makes it with its own PCLOUD_AUTH_TOKEN.
#   manual - 65 pastes the link in the card.
sub bridge_link_mode { my $m = shift // 'web'; return $m eq 'auto' || $m eq 'manual' ? $m : 'web'; }

sub bridge_config {
  my $c = bridge_read_json(bridge_config_file(), {});
  my %cfg = (
    enabled      => $c->{enabled} ? 1 : 0,
    url          => $ENV{OCTOVERSE_WEB_URL} || $c->{url} || $DEFAULT_WEB_URL,
    clientId     => $ENV{OCTOVERSE_BRIDGE_CLIENT_ID} || $c->{clientId} || '',
    clientSecret => $ENV{OCTOVERSE_BRIDGE_CLIENT_SECRET} || $c->{clientSecret} || '',
    devKey       => $ENV{OCTOVERSE_BRIDGE_DEV_KEY} || '',
    linkMode     => bridge_link_mode($c->{linkMode}),
    studioName   => $c->{studioName} || '',
  );
  $cfg{enabled} = 1 if $ENV{OCTOVERSE_BRIDGE_ENABLED};
  $cfg{url} =~ s#/+$##;
  return \%cfg;
}

sub bridge_url_ok {
  my $url = shift // '';
  return 1 if $url =~ m#^https://[A-Za-z0-9.-]+(?::\d+)?$#;
  return 1 if $url =~ m#^http://(?:localhost|127\.0\.0\.1)(?::\d+)?$#;    # local development only
  return 0;
}

sub bridge_ready {
  my $cfg = shift || bridge_config();
  return 0 unless $cfg->{enabled} && bridge_url_ok($cfg->{url});
  return 1 if $cfg->{clientId} && $cfg->{clientSecret};
  return 1 if $cfg->{devKey} && $cfg->{url} =~ m#^http://#;
  return 0;
}

# What the UI may see: never the secret.
sub bridge_status_payload {
  my $cfg = bridge_config();
  my $st = bridge_read_json(bridge_status_file(), {});
  my @pending = bridge_queue_items();
  my @failed = bridge_queue_items(bridge_failed_dir());
  return {
    enabled     => $cfg->{enabled} ? JSON::PP::true : JSON::PP::false,
    ready       => bridge_ready($cfg) ? JSON::PP::true : JSON::PP::false,
    url         => $cfg->{url},
    clientId    => $cfg->{clientId},
    hasSecret   => $cfg->{clientSecret} ? JSON::PP::true : JSON::PP::false,
    linkMode    => $cfg->{linkMode},
    studioName  => $cfg->{studioName},
    pcloudToken => $ENV{PCLOUD_AUTH_TOKEN} ? JSON::PP::true : JSON::PP::false,
    lastOkAt    => $st->{lastOkAt},
    lastTryAt   => $st->{lastTryAt},
    lastError   => $st->{lastError},
    queued      => scalar(@pending),
    needsLink   => [map { bridge_item_public($_) } grep { $_->{needsLink} } @pending],
    failed      => [map { bridge_item_public($_) } @failed[0 .. ($#failed < 9 ? $#failed : 9)]],
  };
}

sub bridge_item_public {
  my $i = shift;
  my $b = $i->{body} || {};
  return {
    id => $i->{id}, type => $i->{type}, createdAt => $i->{createdAt}, error => $i->{lastError},
    title => join(' — ', grep { defined && length } ($b->{artist}, $b->{song} || $b->{title}, $b->{label})),
    filename => $b->{filename},
  };
}

sub bridge_save_config {
  my $d = shift;
  my $c = bridge_read_json(bridge_config_file(), {});
  $c->{enabled} = $d->{enabled} ? JSON::PP::true : JSON::PP::false if exists $d->{enabled};
  if (defined $d->{url} && length $d->{url}) {
    my $u = $d->{url}; $u =~ s/^\s+|\s+$//g; $u =~ s#/+$##;
    # Only the GVNG's site or a local test server from here: the bridge key is
    # sent to this address. Anything else needs OCTOVERSE_WEB_URL on the Mac.
    die "Web address must be $DEFAULT_WEB_URL (or http://localhost:… for testing)\n"
      unless $u eq $DEFAULT_WEB_URL || $u =~ m#^http://(?:localhost|127\.0\.0\.1)(?::\d+)?$#;
    $c->{url} = $u;
  }
  for my $k (qw(clientId clientSecret)) {
    next unless defined $d->{$k} && length $d->{$k};    # empty keeps the saved value
    my $v = $d->{$k}; $v =~ s/^\s+|\s+$//g;
    die "$k looks wrong\n" unless $v =~ /^[A-Za-z0-9._-]{8,200}$/;
    $c->{$k} = $v;
  }
  $c->{linkMode} = bridge_link_mode($d->{linkMode}) if defined $d->{linkMode};
  if (defined $d->{studioName}) { my $n = $d->{studioName}; $n =~ s/[\x00-\x1f]//g; $c->{studioName} = substr($n, 0, 80); }
  if ($d->{forget}) { delete @$c{qw(clientId clientSecret)}; $c->{enabled} = JSON::PP::false; }
  bridge_write_json(bridge_config_file(), $c);
  return bridge_status_payload();
}

# ---------- HTTP via /usr/bin/curl (config file keeps secrets off argv) ----------

sub bridge_curl {
  my (%o) = @_;    # method, url, headers{}, body (string), timeout
  my $dir = File::Spec->catdir($BR{data_dir}, 'web-bridge-tmp');
  make_path($dir) unless -d $dir;
  chmod 0700, $dir;
  my $base = File::Spec->catfile($dir, "req-$$-" . time . '-' . int(rand(1e9)));
  my ($cfg_path, $body_path) = ("$base.cfg", "$base.body");
  my $q = sub { my $s = shift; $s =~ s/(["\\])/\\$1/g; $s =~ s/[\r\n]//g; return qq("$s") };
  open my $cf, '>:raw', $cfg_path or return (0, undef, "could not prepare request: $!");
  chmod 0600, $cfg_path;
  print {$cf} 'url = ', $q->($o{url}), "\n";
  print {$cf} 'request = ', $q->($o{method} || 'GET'), "\n";
  print {$cf} 'header = ', $q->("$_: $o{headers}{$_}"), "\n" for sort keys %{ $o{headers} || {} };
  if (defined $o{body}) {
    open my $bf, '>:raw', $body_path or return (0, undef, "could not prepare body: $!");
    chmod 0600, $body_path;
    print {$bf} $o{body};
    close $bf;
    print {$cf} 'header = ', $q->('Content-Type: application/json'), "\n";
    print {$cf} 'data-binary = ', $q->("\@$body_path"), "\n";
  }
  close $cf;
  my $out = '';
  if (open my $fh, '-|', '/usr/bin/curl', '-sS', '--max-time', ($o{timeout} || 20), '-K', $cfg_path, '-w', "\n%{http_code}") {
    local $/;
    $out = <$fh> // '';
    close $fh;
  }
  unlink $cfg_path, $body_path;
  my ($resp, $code) = $out =~ /^(.*)\n(\d{3})\s*$/s ? ($1, $2) : ('', 0);
  my $data = eval { $bjson->decode($resp) };
  return (0 + $code, $data, $code ? undef : 'network error');
}

sub bridge_call {
  my ($cfg, $method, $path, $payload) = @_;
  my %h;
  if ($cfg->{clientId} && $cfg->{clientSecret}) {
    $h{'CF-Access-Client-Id'} = $cfg->{clientId};
    $h{'CF-Access-Client-Secret'} = $cfg->{clientSecret};
  } elsif ($cfg->{devKey}) {
    $h{'x-bridge-dev'} = $cfg->{devKey};
  }
  return bridge_curl(
    method => $method, url => "$cfg->{url}$path", headers => \%h,
    body => defined $payload ? $bjson->encode($payload) : undef,
  );
}

# ---------- queue ----------

sub bridge_queue_items {
  my $dir = shift || bridge_queue_dir();
  return () unless -d $dir && opendir(my $dh, $dir);
  my @files = sort grep { /^q-[A-Za-z0-9-]+\.json$/ } readdir $dh;
  closedir $dh;
  return grep { $_ } map { my $i = bridge_read_json(File::Spec->catfile($dir, $_), undef); $i->{file} = $_ if $i; $i } @files;
}

sub bridge_enqueue {
  my ($type, $body, $extra) = @_;
  return undef unless bridge_config()->{enabled};
  my $id = sprintf('q-%d-%06d', time, int(rand(1e6)));
  my $item = { id => $id, type => $type, body => $body, createdAt => bridge_now(), attempts => 0, %{ $extra || {} } };
  bridge_write_json(File::Spec->catfile(bridge_queue_dir(), "$id.json"), $item);
  return $id;
}

sub bridge_ext_id {
  my $s = shift // '';
  $s =~ s/[^A-Za-z0-9._:-]+/-/g;
  return substr($s, 0, 120);
}

sub bridge_key_source {
  my $s = lc(shift // '');
  return 'mixed in key' if $s =~ /mixed in key|mik/;
  return 'octo' if $s =~ /octo/;
  return 'producer' if $s =~ /producer/;
  return 'engineer' if $s =~ /engineer/;
  return undef;
}

# Same rule as session-domain.mjs sourceReadiness().
sub bridge_readiness {
  my $asset = lc(shift // '');
  return undef unless length $asset;
  return { ready => JSON::PP::true, sampleRate => 48000, bitDepth => 32 } if $asset =~ /wav/ && $asset =~ /(32|32-bit|32f)/ && $asset =~ /(48|48khz|48 khz)/;
  return { ready => JSON::PP::false, issues => ['WAV available; 32-bit float / 48 kHz preferred'] } if $asset =~ /wav/;
  return { ready => JSON::PP::false, issues => ['Better source recommended: request the WAV'] } if $asset =~ /mp3|m4a|aac/;
  return undef;
}

# A tracked session (server.pl's record) -> PUT /api/bridge/sessions/:id
sub bridge_enqueue_session {
  my ($r, $extra) = @_;
  return unless $r && $r->{sessionId};
  my @beats;
  for my $b (@{ $r->{bridgeBeats} || [] }) { push @beats, { title => $b->{title}, action => $b->{action} } if $b->{title} }
  my %body = (
    artist => $r->{artist}, song => $r->{song}, beat => $r->{beat}, producer => $r->{producer}, engineer => $r->{engineer},
    bpm => $r->{beatBpm} || $r->{producerBpm} || $r->{octoBpm},
    key => $r->{confirmedKey} || $r->{beatKey} || $r->{producerKey} || $r->{octoKey},
    keySource => bridge_key_source($r->{confirmedKeySource} || $r->{beatKeySource} || ($r->{producerKey} ? 'producer' : $r->{octoKey} ? 'octo' : '')),
    startedAt => $r->{startedAt},
    (@beats ? (beats => \@beats) : ()),
    %{ $extra || {} },
  );
  delete $body{$_} for grep { !defined $body{$_} } keys %body;
  bridge_enqueue('session', \%body, { path => '/api/bridge/sessions/' . bridge_ext_id($r->{sessionId}) });
}

# Keep the list of beats a session used / auditioned on the tracked record.
sub bridge_note_beat {
  my ($r, $title) = @_;
  return unless $r && defined $title && length $title;
  my $list = $r->{bridgeBeats} ||= [];
  $_->{action} = 'auditioned' for grep { $_->{action} eq 'used' && $_->{title} ne $title } @$list;
  my ($have) = grep { $_->{title} eq $title } @$list;
  if ($have) { $have->{action} = 'used' } else { push @$list, { title => $title, action => 'used' } }
}

sub bridge_kind_for_label {
  my $l = shift // '';
  return $l =~ /master/i ? 'master' : $l =~ /rough|bounce/i ? 'rough' : 'mix';
}

# A delivered version (server.pl deliver_session) -> POST /api/bridge/deliveries
sub bridge_enqueue_delivery {
  my ($d, $version, $stored) = @_;
  return unless $version && $version->{id};
  bridge_enqueue('delivery', {
    externalId => bridge_ext_id($version->{id}),
    ($d->{sessionId} ? (sessionExternalId => bridge_ext_id($d->{sessionId})) : ()),
    artist => $d->{artist}, song => $d->{song},
    kind => bridge_kind_for_label($version->{label}), label => $version->{label},
    filename => $version->{filename}, deliveredAt => $version->{deliveredAt},
  }, { needsLink => JSON::PP::true, local => { path => $stored->{path}, fileId => $stored->{fileId} } });
}

# A beat preserved into BEAT-LIBRARY -> POST /api/bridge/beats
sub bridge_enqueue_beat {
  my ($d, $canonical) = @_;
  return unless $canonical && $canonical->{path} && !$canonical->{reused};
  my $title = $d->{beat} || $d->{title} || basename($canonical->{path});
  $title =~ s/\.[A-Za-z0-9]{2,5}$//;
  bridge_enqueue('beat', {
    title => $title, producer => $d->{mainProducer} || $d->{producer},
    additionalProducers => ref($d->{additionalProducers}) eq 'ARRAY' ? $d->{additionalProducers} : [],
    bpm => $d->{beatBpm} || $d->{producerBpm}, key => $d->{beatKey} || $d->{producerKey},
    filename => basename($canonical->{path}),
  }, { needsLink => JSON::PP::true, local => { path => $canonical->{path} } });
}

# 65 pastes a share link by hand (manual mode, or auto failed).
sub bridge_set_link {
  my ($id, $link) = @_;
  die "Unknown item\n" unless defined $id && $id =~ /^q-\d+-\d{6}$/;
  $link //= ''; $link =~ s/^\s+|\s+$//g;
  die "Paste a pCloud or Dropbox share link\n"
    unless $link =~ m#^https://(?:u\.pcloud\.link|e\.pcloud\.link|my\.pcloud\.com|(?:www\.)?pcloud\.com|(?:www\.)?dropbox\.com)/#i;
  my $path = File::Spec->catfile(bridge_queue_dir(), "$id.json");
  my $failed = File::Spec->catfile(bridge_failed_dir(), "$id.json");
  my $item = bridge_read_json($path, undef) || bridge_read_json($failed, undef) or die "Unknown item\n";
  die "This item has no link\n" if $item->{type} eq 'session';
  $item->{body}{link} = $link;
  $item->{needsLink} = JSON::PP::false;
  $item->{attempts} = 0;
  delete $item->{lastError};
  bridge_write_json($path, $item);
  unlink $failed;
  return { ok => JSON::PP::true };
}

sub bridge_retry_failed {
  my $dir = bridge_failed_dir();
  for my $i (bridge_queue_items($dir)) {
    $i->{attempts} = 0; delete $i->{lastError};
    bridge_write_json(File::Spec->catfile(bridge_queue_dir(), $i->{file}), $i);
    unlink File::Spec->catfile($dir, $i->{file});
  }
  return bridge_status_payload();
}

# ---------- pCloud share links (auto mode) ----------

# The file's path inside pCloud: what follows the "pCloud Drive" mount.
sub bridge_pcloud_path {
  my $local = shift // '';
  my $root = $ENV{PCLOUD_DRIVE_ROOT};
  if ($root) { $root =~ s#/+$##; return substr($local, length $root) if index($local, "$root/") == 0; }
  return "/$1" if $local =~ m#/(?:pCloud Drive|pCloudDrive)/(.+)$#;
  return undef;
}

sub bridge_pcloud_link {
  my $local = shift || {};
  my $token = $ENV{PCLOUD_AUTH_TOKEN} || '';
  return (undef, 'no pCloud token on this Mac') unless $token;
  my $api = $ENV{PCLOUD_API_HOST} || 'api.pcloud.com';
  return (undef, 'invalid pCloud host') unless $api =~ /^(?:api|eapi)\.pcloud\.com$/;
  my $esc = sub { my $s = shift; $s =~ s/([^A-Za-z0-9\-._~\/])/sprintf('%%%02X', ord($1))/eg; $s };
  my $target;
  if ($local->{fileId} && $local->{fileId} =~ /^\d+$/) { $target = "fileid=$local->{fileId}" }
  elsif (my $p = bridge_pcloud_path($local->{path})) { $target = 'path=' . $esc->($p) }
  else { return (undef, 'file is not inside pCloud Drive') }
  my ($code, $d) = bridge_curl(method => 'GET', url => "https://$api/getfilepublink?$target&auth=" . $esc->($token), timeout => 20);
  return ($d->{link}, undef) if $code == 200 && $d && defined $d->{result} && $d->{result} == 0 && $d->{link};
  return (undef, 'pCloud did not make a link' . ($d && $d->{error} ? ": $d->{error}" : ''));
}

# ---------- Octo's studio questions ----------

sub bridge_latest_session {
  my $store = bridge_read_json($BR{tracked_sessions_file}, { sessions => [] });
  my @s = sort { ($b->{startedAt} || '') cmp ($a->{startedAt} || '') } @{ $store->{sessions} || [] };
  return $s[0];
}

sub bridge_answer {
  my $command = shift // '';
  if ($command eq 'storage') {
    my $h = main::pcloud_health();
    return { text => $h->{message} || 'pCloud storage is not available on this Mac.' } unless $h->{connected};
    return { text => "pCloud: $h->{labels}{free} free of $h->{labels}{quota} ($h->{percentUsed}% used, $h->{status})." };
  }
  if ($command eq 'session') {
    my $r = bridge_latest_session() or return { text => 'No tracked sessions on the studio Mac yet.' };
    my @bits = grep { defined && length } (
      $r->{beat} ? "on $r->{beat}" : undef, $r->{engineer} ? "eng. $r->{engineer}" : undef,
      ($r->{confirmedKey} ? "key $r->{confirmedKey} ($r->{confirmedKeySource})" : undef),
    );
    return { text => "Latest session: $r->{artist} — $r->{song}" . (@bits ? ', ' . join(', ', @bits) : '') . ", started $r->{startedAt}" . ($r->{organizationStatus} ? " · $r->{organizationStatus}" : '') . '.' };
  }
  if ($command eq 'wav') {
    my @files = sort { $b->{mtime} <=> $a->{mtime} } @{ main::list_beats() || [] };
    return { text => 'No audio files in the beat intake folder.' } unless @files;
    my @top = @files[0 .. ($#files < 7 ? $#files : 7)];
    return { text => scalar(@files) . ' audio file' . (@files == 1 ? '' : 's') . ' in the beat intake folder. Newest:', items => [map { "$_->{name} · " . main::fmt($_->{size}) . " · $_->{modified}" } @top] };
  }
  if ($command eq 'bounces') {
    my $r = bridge_latest_session();
    return { text => 'No session folder is linked to the latest session.' } unless $r && $r->{sessionPath};
    my @files = sort { $b->{mtime} <=> $a->{mtime} } @{ main::list_bounces($r->{sessionPath}) || [] };
    return { text => "No bounces yet in $r->{song}." } unless @files;
    my @top = @files[0 .. ($#files < 7 ? $#files : 7)];
    return { text => scalar(@files) . " bounce" . (@files == 1 ? '' : 's') . " in $r->{artist} — $r->{song}. Newest:", items => [map { "$_->{name} · $_->{modified}" } @top] };
  }
  return { text => "The studio Mac doesn't know \"$command\" yet." };
}

# ---------- one round: heartbeat, answers, queue ----------

sub bridge_heartbeat_payload {
  my $cfg = shift;
  my $pt = eval { main::pro_tools_status(0) } || {};
  my $h = eval { main::pcloud_health() } || {};
  return {
    name => $cfg->{studioName} || (split /\./, hostname())[0] || 'Studio Mac',
    appVersion => $BR{app_version},
    proTools => { connected => $pt->{processRunning} ? JSON::PP::true : JSON::PP::false, state => $pt->{state}, label => $pt->{label} },
    ($h->{connected} ? (storage => { freeBytes => 0 + $h->{freeBytes}, totalBytes => 0 + $h->{quotaBytes} }) : ()),
  };
}

sub bridge_round {
  my $cfg = bridge_config();
  return { ok => JSON::PP::false, error => 'bridge is off or not set up' } unless bridge_ready($cfg);
  my $status = bridge_read_json(bridge_status_file(), {});
  $status->{lastTryAt} = bridge_now();
  my ($code, $d, $err) = bridge_call($cfg, 'POST', '/api/bridge/heartbeat', bridge_heartbeat_payload($cfg));
  if ($code != 200) {
    $status->{lastError} = $code == 401 ? 'The web refused the bridge key (401). Check the client id / secret.' : $code ? "Heartbeat failed ($code)" : "Can't reach $cfg->{url} ($err)";
    bridge_write_json(bridge_status_file(), $status);
    return { ok => JSON::PP::false, error => $status->{lastError} };
  }
  for my $q (@{ $d->{requests} || [] }) {
    next unless $q->{id} && $q->{id} =~ /^[0-9a-f-]{32,36}$/;
    my $answer = eval { bridge_answer($q->{command}) } || { text => 'The studio Mac could not check that right now.' };
    bridge_call($cfg, 'POST', "/api/bridge/requests/$q->{id}/answer", { answer => $answer });
  }
  my $sent = 0;
  for my $item (bridge_queue_items()) {
    last if $sent >= 20;
    my $path = File::Spec->catfile(bridge_queue_dir(), $item->{file});
    if ($item->{needsLink}) {
      next if $cfg->{linkMode} eq 'manual' || ($item->{autoTries} || 0) >= 3;
      if ($cfg->{linkMode} eq 'web') {
        # Only the path inside pCloud travels; the web makes the share link.
        if (my $p = bridge_pcloud_path(($item->{local} || {})->{path})) {
          $item->{body}{pcloudPath} = $p; $item->{needsLink} = JSON::PP::false; delete $item->{lastError};
        } else {
          $item->{autoTries} = 3; $item->{lastError} = 'file is not inside pCloud Drive — paste the share link in settings';
          bridge_write_json($path, $item); next;
        }
      } else {
        my ($link, $lerr) = bridge_pcloud_link($item->{local});
        if ($link) { $item->{body}{link} = $link; $item->{needsLink} = JSON::PP::false; delete $item->{lastError}; }
        else { $item->{autoTries}++; $item->{lastError} = "$lerr — paste the share link in settings"; bridge_write_json($path, $item); next; }
      }
    }
    my $method = $item->{type} eq 'session' ? 'PUT' : 'POST';
    my $route = $item->{type} eq 'session' ? $item->{path} : $item->{type} eq 'delivery' ? '/api/bridge/deliveries' : '/api/bridge/beats';
    my ($c, $resp, $e) = bridge_call($cfg, $method, $route, $item->{body});
    $sent++;
    if ($c >= 200 && $c < 300) { unlink $path; next; }
    $item->{attempts}++;
    $item->{lastError} = $resp && $resp->{error} ? $resp->{error} : $c ? "HTTP $c" : ($e || 'network error');
    # Refused (bad input), or still failing after 5 rounds (e.g. a dead link): park it.
    # 409 = pCloud not connected on the web yet: keep trying for a while.
    if (($c >= 400 && $c < 500 && $c != 401 && $c != 408 && $c != 409 && $c != 429) || ($c && $item->{attempts} >= 5)) {
      make_path(bridge_failed_dir()) unless -d bridge_failed_dir();
      bridge_write_json(File::Spec->catfile(bridge_failed_dir(), $item->{file}), $item);
      unlink $path;
    } else {
      bridge_write_json($path, $item);
      last;    # web or network trouble: try again next round, in order
    }
  }
  $status->{lastOkAt} = bridge_now();
  delete $status->{lastError};
  bridge_write_json(bridge_status_file(), $status);
  return { ok => JSON::PP::true, sent => $sent };
}

# Worker process: never holds the listening socket, exits with the app.
#
# It is a grandchild (double fork), not a child: server.pl ignores SIGCHLD,
# and with that every system() / piped close in the app would wait for *all*
# children to exit, the never-ending worker included.
sub bridge_worker_pid_file { File::Spec->catfile($BR{data_dir}, 'web-bridge-worker.pid') }

sub bridge_start_worker {
  my $server = shift;
  return if $ENV{OCTOVERSE_BRIDGE_DISABLE_WORKER};
  my $parent = $$;
  pipe(my $rd, my $wr) or return;
  my $pid = fork();
  return unless defined $pid;
  if ($pid) {
    close $wr;
    my $worker = <$rd>;
    close $rd;
    waitpid($pid, 0);
    chomp $worker if defined $worker;
    return unless $worker && $worker =~ /^\d+$/;
    # The app stopping (lifecycle sends TERM) takes the worker with it at once.
    for my $sig (qw(TERM INT HUP)) {
      $SIG{$sig} = sub { kill 'TERM', $worker; exit 0 };
    }
    return $worker;
  }
  close $rd;
  my $g = fork();
  if (!defined $g || $g) {
    print {$wr} ($g // ''), "\n";
    close $wr;
    POSIX::_exit(0);
  }
  close $wr;
  close $server if $server;
  POSIX::setsid();
  $0 = 'octoverse-web-bridge';
  $SIG{$_} = 'DEFAULT' for qw(TERM INT HUP CHLD);
  bridge_write_json(bridge_worker_pid_file(), { pid => $$, app => $parent });
  my $interval = $ENV{OCTOVERSE_BRIDGE_INTERVAL} && $ENV{OCTOVERSE_BRIDGE_INTERVAL} =~ /^\d+$/ ? $ENV{OCTOVERSE_BRIDGE_INTERVAL} : $BRIDGE_INTERVAL;
  while (1) {
    eval { bridge_round() };
    for (1 .. $interval) {
      exit 0 unless kill 0, $parent;
      sleep 1;
    }
  }
}

1;
