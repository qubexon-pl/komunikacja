/* ============================================================================
   Shared calendar of the Podavo apps, in the shared accounts database podavo-mdm (schema mdm).
   Apply once in the podavo-mdm project (C:\dev\podavo-mdm), like its other migrations. Idempotent.

   Every app keeps only its own rows (AppCode) and replaces them whenever its calendar changes; it reads the other
   apps' rows and shows them read-only:
     voyage  writes  trip (a booked trip, whole days), off (day off), busy (blocked day)    — src/shared-calendar.js
     clean   writes  job (an agreed cleaning, its day), busy (a private event, with hours)  — server/sharedCalendar.ts
   Days are local (Europe/Warsaw). StartTime/EndTime are set only for events with hours (then on one day).
   Both apps already connect to podavo-mdm with read/write on schema mdm, so no new grants are needed.
   ============================================================================ */
IF OBJECT_ID(N'mdm.CalendarEvent', N'U') IS NULL
BEGIN
  CREATE TABLE mdm.CalendarEvent (
    AccountId  varchar(40)   NOT NULL CONSTRAINT FK_CalendarEvent_Account REFERENCES mdm.Account (AccountId) ON DELETE CASCADE,
    AppCode    varchar(16)   NOT NULL CONSTRAINT FK_CalendarEvent_App REFERENCES mdm.App (AppCode),
    EventId    varchar(60)   NOT NULL,
    KindCode   varchar(12)   NOT NULL CONSTRAINT CK_CalendarEvent_Kind CHECK (KindCode IN ('trip', 'off', 'busy', 'job')),
    StartsOn   date          NOT NULL,
    EndsOn     date          NOT NULL,
    StartTime  time(0)       NULL,
    EndTime    time(0)       NULL,
    Title      nvarchar(200) NULL,
    UpdatedAt  datetime2(0)  NOT NULL CONSTRAINT DF_CalendarEvent_UpdatedAt DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT PK_CalendarEvent PRIMARY KEY (AccountId, AppCode, EventId),
    CONSTRAINT CK_CalendarEvent_Range CHECK (EndsOn >= StartsOn),
    CONSTRAINT CK_CalendarEvent_Hours CHECK ((StartTime IS NULL AND EndTime IS NULL) OR (StartTime IS NOT NULL AND EndTime IS NOT NULL))
  );
  CREATE INDEX IX_CalendarEvent_Account ON mdm.CalendarEvent (AccountId, StartsOn);
END;
GO
