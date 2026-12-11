-- Status and deposit changes are recorded transactionally with the order update.
CREATE TRIGGER IF NOT EXISTS order_status_history AFTER UPDATE OF status ON orders
WHEN OLD.status != NEW.status
BEGIN
 INSERT INTO events(order_id,actor,kind,body,visible) VALUES(NEW.id,'Off Streets On Sports','Status',NEW.status,1);
END;
CREATE TRIGGER IF NOT EXISTS order_deposit_history AFTER UPDATE OF deposit_paid ON orders
WHEN OLD.deposit_paid != NEW.deposit_paid
BEGIN
 INSERT INTO events(order_id,actor,kind,body,visible) VALUES(NEW.id,'Off Streets On Sports','Deposit',CASE WHEN NEW.deposit_paid=1 THEN 'Deposit marked paid' ELSE 'Deposit marked unpaid' END,1);
END;
