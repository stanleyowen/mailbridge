#!/bin/sh
# Sets the firewall for the program that shares this network, then stays out of
# the way. That program has no right to change it.
#   ALLOW_OUT  ports it may reach on the public internet, e.g. "443, 993"
#   ALLOW_IN   ports it may be reached on (optional)
#   ALLOW_FROM the only addresses that may do so, e.g. "10.0.0.0/28" (optional)
#   PEER       one more private address and port it may reach, e.g. "10.0.0.2 tcp dport 80" (optional)
#   DATABASE   the one private address it may reach, on port 5432
#   RESOLVERS  DNS servers, e.g. "1.1.1.1, 8.8.8.8"
set -eu
in_rule=
[ -z "${ALLOW_IN:-}" ] || in_rule="${ALLOW_FROM:+ip saddr $ALLOW_FROM }tcp dport { $ALLOW_IN } accept"
peer_rule=
[ -z "${PEER:-}" ] || peer_rule="ip daddr $PEER accept"
nft -f - <<RULES
table inet guard {
  chain out {
    type filter hook output priority 0; policy drop;
    oif "lo" accept
    ct state established,related accept
    ip daddr $DATABASE tcp dport 5432 accept
    $peer_rule
    ip daddr { 0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.0.0.0/24, 192.168.0.0/16, 198.18.0.0/15, 224.0.0.0/3 } drop
    ip daddr { $RESOLVERS } meta l4proto { tcp, udp } th dport 53 accept
    meta nfproto ipv4 tcp dport { $ALLOW_OUT } accept
  }
  chain in {
    type filter hook input priority 0; policy drop;
    iif "lo" accept
    ct state established,related accept
    $in_rule
  }
}
RULES
echo '{"event":"guard_ready"}'
trap 'exit 0' TERM INT
while :; do sleep 86400 & wait $!; done
