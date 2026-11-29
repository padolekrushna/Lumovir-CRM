"""Notification provider interface. DemoProvider only LOGS to the
notifications table with status demo_not_connected — no real gateway calls
anywhere in this codebase. Connecting a real gateway later = a new provider
class + config change, not a rewrite."""
from .. import models


class NotificationProvider:
    def send(self, db, channel, recipient_mobile, event, message, complaint_id=None):
        raise NotImplementedError


class DemoProvider(NotificationProvider):
    def send(self, db, channel, recipient_mobile, event, message, complaint_id=None):
        row = models.Notification(
            channel=channel, recipient_mobile=recipient_mobile, event=event,
            message=message + " [Demo — not connected · No message sent]",
            status="demo_not_connected", complaint_id=complaint_id)
        db.add(row)
        db.commit()
        return row


provider = DemoProvider()


def notify(db, channel, recipient_mobile, event, message, complaint_id=None):
    return provider.send(db, channel, recipient_mobile, event, message, complaint_id)


def notify_customer(db, complaint, event, message):
    mobile = complaint.alternate_mobile or _customer_mobile(db, complaint)
    if mobile:
        notify(db, "whatsapp", mobile, event, message, complaint_id=complaint.id)
        notify(db, "sms", mobile, event, message, complaint_id=complaint.id)


def _customer_mobile(db, complaint):
    cust = db.query(models.Customer).filter_by(id=complaint.customer_id).first()
    return cust.mobile if cust else None
