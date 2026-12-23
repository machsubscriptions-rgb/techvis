#!/usr/bin/perl
# TechVis: build without Node or esbuild.
#
# Does what build.sh does, for a machine that has neither: writes
#   dist/app.js = vendor/techvis-vendor.js + every module under src/ + "})();"
# and copies src/index.html and src/style.css into dist/.
#
# Run it with any Perl 5 (Git for Windows ships one):
#   perl build-no-node.pl
# From PowerShell:
#   & "C:\Program Files\Git\usr\bin\perl.exe" build-no-node.pl
#
# How it differs from the esbuild build: the output is not minified (app.js is about 0.5 MB larger),
# and each module is wrapped in its own function instead of being merged into one scope. The modules
# run in the same order the browser would run them as ES modules, starting from src/main.js.
#
# What it understands, one statement per line, as src/ is written today:
#   import * as X from '...';      import { a, b as c } from '...';      import '...';
#   export const / function / async function / class NAME ...
#   export { a, b as c };          export { a, b } from '...';
# A second name on an `export const` line (export const A = 1, B = 2;) is picked up when another
# module imports it. Anything else stops the build with the line that was not understood:
# export let / var, export default, an import spread over several lines, a circular import.
# Libraries come from the vendor file through the names listed in shim/, as with build.sh
# (see "Building without npm" in README.md before importing something new from three).
use strict; use warnings;

my $root = shift @ARGV;
unless (defined $root) { $root = $0; $root =~ s{[\\/][^\\/]*$}{} or $root = '.'; }
my $src = "$root/src";
-f "$src/main.js" or die "No src/main.js under $root. Run this from the source folder, or pass the folder as the argument.\n";

sub slurp { my $p = shift; open my $fh, '<:raw', $p or die "$p: $!\n"; local $/; my $d = <$fh>; close $fh; return $d; }
sub spit { my ($p, $d) = @_; open my $fh, '>:raw', $p or die "$p: $!\n"; print $fh $d; close $fh; }

# ---------- libraries: the vendor file's __TVV table, and the names shim/ says it carries ----------
my %lib = (
  'three' => ['__TVV.three', 'three.js'],
  '@sparkjsdev/spark' => ['__TVV.spark', 'spark.js'],
  'mp4-muxer' => ['__TVV.mux', 'mp4-muxer.js'],
  'three/addons/controls/TransformControls.js' => ['__TVV.tc', 'TransformControls.js'],
  'three/addons/loaders/GLTFLoader.js' => ['__TVV.gltf', 'GLTFLoader.js'],
);
my %libNames;
for my $name (keys %lib) { for my $l (split /\n/, slurp("$root/shim/$lib{$name}[1]")) { $libNames{$name}{$1} = 1 if $l =~ /^export const ([\w\$]+)/; } }

sub modvar { my $n = shift; $n =~ s/[^A-Za-z0-9]/_/g; return "__tvm_$n"; }
sub depname { my ($spec, $m) = @_; $spec =~ m{^\./([\w\-.]+)\.js$} or die "src/$m.js: cannot follow import '$spec' (only './name.js' and the libraries in shim/)\n"; return $1; }
# "a, b as c" -> ([a, a], [b, c])
sub bindings { my ($list, $m) = @_; my @out;
  for my $it (grep { length } map { s/^\s+|\s+$//gr } split /,/, $list) {
    if ($it =~ /^([\w\$]+)$/) { push @out, [$1, $1]; } elsif ($it =~ /^([\w\$]+)\s+as\s+([\w\$]+)$/) { push @out, [$1, $2]; } else { die "src/$m.js: cannot read '$it' in an import or export list\n"; }
  }
  return @out;
}

# ---------- read one module: rewrite its import and export lines, note what it needs ----------
sub parse {
  my $m = shift;
  -f "$src/$m.js" or die "src/$m.js is imported but does not exist\n";
  my $code = slurp("$src/$m.js"); $code =~ s/\r\n/\n/g;
  my %r = (code => $code, head => [], ret => [], exports => {}, ns => {}, deps => [], need => []);
  my @lines = split /\n/, $code, -1;
  my $Q = qr/['"]([^'"]+)['"]/;
  for my $ln (@lines) {
    next unless $ln =~ /^(?:import|export)\b/;
    if ($ln =~ /^import\s+\*\s+as\s+([\w\$]+)\s+from\s+$Q;\s*$/) {
      my ($alias, $from) = ($1, $2);
      if ($lib{$from}) { push @{ $r{head} }, "const $alias = $lib{$from}[0];"; $r{ns}{$alias} = { lib => $from }; }
      else { my $dep = depname($from, $m); push @{ $r{deps} }, $dep; push @{ $r{head} }, "const $alias = " . modvar($dep) . ";"; $r{ns}{$alias} = { mod => $dep }; }
      $ln = "// $ln";
    } elsif ($ln =~ /^import\s+\{([^}]+)\}\s+from\s+$Q;\s*$/) {
      my ($list, $from) = ($1, $2); my @b = bindings($list, $m);
      my $pat = join(', ', map { $_->[0] eq $_->[1] ? $_->[0] : "$_->[0]: $_->[1]" } @b);
      if ($lib{$from}) { for (@b) { die "src/$m.js: '$_->[0]' is not in shim/$lib{$from}[1]. See \"Building without npm\" in README.md.\n" unless $libNames{$from}{ $_->[0] }; } push @{ $r{head} }, "const { $pat } = $lib{$from}[0];"; }
      else { my $dep = depname($from, $m); push @{ $r{deps} }, $dep; push @{ $r{need} }, [$dep, $_->[0], 1, "import { $_->[0] }"] for @b; push @{ $r{head} }, "const { $pat } = " . modvar($dep) . ";"; }
      $ln = "// $ln";
    } elsif ($ln =~ /^import\s+$Q;\s*$/) {
      my $from = $1; unless ($lib{$from}) { push @{ $r{deps} }, depname($from, $m); }
      $ln = "// $ln";
    } elsif ($ln =~ /^export\s+\{([^}]*)\}\s+from\s+$Q;\s*$/) {
      my ($list, $from) = ($1, $2); my $dep = depname($from, $m); push @{ $r{deps} }, $dep;
      for (bindings($list, $m)) { push @{ $r{need} }, [$dep, $_->[0], 1, "export { $_->[0] }"]; push @{ $r{ret} }, "$_->[1]: " . modvar($dep) . ".$_->[0]"; $r{exports}{ $_->[1] } = 1; }
      $ln = "// $ln";
    } elsif ($ln =~ /^export\s+\{([^}]*)\};\s*$/) {
      for (bindings($1, $m)) { push @{ $r{ret} }, $_->[0] eq $_->[1] ? $_->[0] : "$_->[1]: $_->[0]"; $r{exports}{ $_->[1] } = 1; }
      $ln = "// $ln";
    } elsif ($ln =~ /^export\s+(?:async\s+function\*?|function\*?|const|class)\s+([\w\$]+)/) {
      push @{ $r{ret} }, $1; $r{exports}{$1} = 1;
      $ln =~ s/^export\s+//;
    } else { die "src/$m.js: this line is not understood by build-no-node.pl (see the top of that file):\n  $ln\n"; }
  }
  $r{body} = join("\n", @lines);
  # NS.member for every `import * as NS`
  for my $alias (sort keys %{ $r{ns} }) {
    my %seen; my $q = quotemeta $alias;
    while ($r{body} =~ /(?<![\w\$.])$q\.([A-Za-z_\$][\w\$]*)/g) { $seen{$1} = 1; }
    for my $name (sort keys %seen) {
      if (my $l = $r{ns}{$alias}{lib}) { warn "note: src/$m.js uses $alias.$name, which is not in shim/$lib{$l}[1]\n" unless $libNames{$l}{$name}; }
      else { push @{ $r{need} }, [$r{ns}{$alias}{mod}, $name, 0, "$alias.$name"]; }
    }
  }
  return \%r;
}

# ---------- every module reachable from main.js, in the order ES modules run ----------
my (%mod, %state, @order);
sub visit {
  my ($m, $from) = @_;
  my $st = $state{$m} // '';
  return if $st eq 'done';
  die "src/$from.js and src/$m.js import each other (a circular import). This script cannot order those: use esbuild (build.sh).\n" if $st eq 'busy';
  $state{$m} = 'busy';
  $mod{$m} = parse($m);
  visit($_, $m) for @{ $mod{$m}{deps} };
  $state{$m} = 'done'; push @order, $m;
}
visit('main', '');

# ---------- every name a module asks another for must be there ----------
my $problems = 0;
for my $m (@order) {
  for my $n (@{ $mod{$m}{need} }) {
    my ($dep, $name, $must, $what) = @$n;
    next if $mod{$dep}{exports}{$name};
    if ($mod{$dep}{code} =~ /^export\s+const\b[^\n]*,\s*\Q$name\E\s*=(?!=)/m) { push @{ $mod{$dep}{ret} }, $name; $mod{$dep}{exports}{$name} = 1; next; } # a second name on an export const line
    if ($must) { warn "error: src/$m.js has $what from './$dep.js', but $dep.js does not export it\n"; $problems++; }
    else { warn "note: src/$m.js uses $what, but $dep.js does not export it (it will be undefined)\n"; }
  }
}
# ---------- a name declared twice at the top of one module ----------
# In the bundle the later one would quietly replace the earlier (in a real ES module it is an error). It happened in 1.0.2:
# a new letGo took the place of the one that lets held redraws run.
for my $m (@order) {
  my %seen;
  for my $l (split /\n/, $mod{$m}{code}) {
    next unless $l =~ /^(?:export\s+)?(?:async\s+)?(?:function\*?|const|let|var|class)\s+([\w\$]+)/;
    if ($seen{$1}++) { warn "error: src/$m.js declares '$1' twice at the top level\n"; $problems++; }
  }
}
die "Not built.\n" if $problems;

# ---------- write ----------
my $app = '';
for my $m (@order) {
  my $r = $mod{$m};
  $app .= "// ---- src/$m.js ----\nconst " . modvar($m) . " = (() => {\n" . join("\n", @{ $r->{head} }) . "\n" . $r->{body} . "\nreturn { " . join(', ', @{ $r->{ret} }) . " };\n})();\n";
}
my $vendor = slurp("$root/vendor/techvis-vendor.js");
die "vendor/techvis-vendor.js does not end with its __TVV table: is it the right file?\n" unless $vendor =~ /var __TVV=\{/ && $vendor =~ /\}\};\s*$/;
mkdir "$root/dist" unless -d "$root/dist";
spit("$root/dist/app.js", $vendor . "\n(() => {\n" . $app . "})();\n})();\n");
spit("$root/dist/$_", slurp("$src/$_")) for ('index.html', 'style.css');

my $nexp = 0; $nexp += scalar keys %{ $mod{$_}{exports} } for @order;
printf "Built dist/app.js: %d modules (%s), %d exports, %.2f MB\n", scalar(@order), join(' ', @order), $nexp, (-s "$root/dist/app.js") / 1e6;
print "Open dist/index.html in Chrome. If a tab is already open on it, reload with Ctrl+Shift+R.\n";
