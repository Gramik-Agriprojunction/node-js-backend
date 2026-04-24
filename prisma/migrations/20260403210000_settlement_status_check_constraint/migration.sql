-- Fixed status values: success, pending, disputed, settled
ALTER TABLE "delivery_boy_settlements"
  ADD CONSTRAINT "delivery_boy_settlements_status_check"
  CHECK ("status" IN ('success', 'pending', 'disputed', 'settled'));
