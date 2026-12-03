-- The agent code a farmer gave when starting an in-app payment.
--
-- Starting a payment proves nothing: anybody can ask for an M-Pesa prompt on any number. So the code
-- waits here, already checked against `agents`, and is written onto the farm only once the callback
-- confirms money arrived from that number. Until then it earns nothing and grants no recovery rights.
ALTER TABLE pending_payments ADD COLUMN agent_code TEXT;
