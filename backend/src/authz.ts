/**
 * Who may act on which farm.
 *
 * Kept as pure functions so the rules are asserted in tests rather than trusted to a reading of a
 * route handler. Each of these guards a key to somebody's records.
 */

/**
 * Whether a caller may issue a recovery code for a phone number.
 *
 * An agent may recover only a farm whose `agent_code` names them. That column is written only when
 * money has actually arrived from the farmer's own number (see the payment callback), so it is the
 * one agent link nobody can forge.
 *
 * Nothing the server is merely *told* counts: not a referral, and not the agent code an install
 * reports in its backups. Both arrive on open endpoints that accept any phone number, so trusting
 * them let anybody register as an agent, name a stranger's number, and pull that farmer's records.
 * A farmer who has not paid yet is therefore recovered by SMS, or by the admin.
 */
export function mayRecoverPhone(args: {
  isAdmin: boolean;
  callerAgentCode: string | null;
  farmAgentCode: string | null;
}): boolean {
  if (args.isAdmin) return true;
  if (!args.callerAgentCode || !args.farmAgentCode) return false;
  return args.farmAgentCode === args.callerAgentCode;
}
