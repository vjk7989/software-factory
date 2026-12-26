#!/usr/bin/perl
# Runs a heavy job alone on this Mac, with a time limit that starts once the shared lock is held.
# Usage: scripts/ci/locked.pl <minutes, at most 45> <command> [arguments...]
# At the limit the job and everything it started is stopped, and the exit code is 124: failed, never passed.
use strict;
use warnings;
use Cwd 'abs_path';
use File::Basename 'dirname';

my $inside = @ARGV && $ARGV[0] eq '--inside' && shift @ARGV;
my $minutes = shift @ARGV // '';
die "usage: locked.pl <minutes, at most 45> <command>...\n" unless @ARGV && $minutes =~ /^\d+(\.\d+)?$/ && $minutes > 0 && $minutes <= 45;

if (!$inside) {
  my $self = abs_path($0);
  my $lock = $ENV{FACTORY_BUILD_LOCK} // dirname($self) . '/../../../run/.heavy-build.lock';
  exec '/usr/bin/lockf', '-k', $lock, '/usr/bin/perl', $self, '--inside', $minutes, @ARGV or die "lockf: $!\n";
}

# Also those that left the job's process group.
sub everything {
  my ($root) = @_;
  my (%children, %group);
  for (`/bin/ps -axo pid=,ppid=,pgid=`) {
    my ($pid, $parent, $pgid) = split;
    push @{ $children{$parent} }, $pid;
    $group{$pid} = $pgid;
  }
  my @found = ($root, grep { $group{$_} == $root } keys %group);
  my %seen;
  my @all;
  while (defined(my $pid = shift @found)) {
    next if $seen{$pid}++;
    push @all, $pid;
    push @found, @{ $children{$pid} // [] };
  }
  return @all;
}

my $job = fork() // die "fork: $!\n";
if (!$job) {
  setpgrp(0, 0);
  exec { $ARGV[0] } @ARGV or do { warn "$ARGV[0]: $!\n"; exit 127 };
}
my $stop = sub {
  my ($code, $why) = @_;
  warn "locked.pl: $why; stopping the job\n";
  my @all = everything($job);
  kill 'TERM', @all;
  sleep 5;
  kill 'KILL', @all, everything($job);
  exit $code;
};
$SIG{ALRM} = sub { $stop->(124, "time limit of $minutes min reached") };
$SIG{$_} = sub { $stop->(130, 'interrupted') } for qw(INT TERM HUP);
alarm(int($minutes * 60 + 0.999));
waitpid($job, 0);
my $status = $?;
alarm 0;
exit($status & 127 ? 128 + ($status & 127) : $status >> 8);
