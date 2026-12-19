-- Indici per il cron di notifica al compimento dei 18 anni e per hasNotification(userId, type).

CREATE INDEX "PlayerProfile_birthDate_idx" ON "PlayerProfile"("birthDate");
CREATE INDEX "Notification_userId_type_idx" ON "Notification"("userId", "type");
