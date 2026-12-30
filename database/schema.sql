IF OBJECT_ID(N'dbo.GtfsFeedImport', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.GtfsFeedImport (
        agency_code NVARCHAR(10) NOT NULL,
        source_hash CHAR(64) NOT NULL,
        imported_at DATETIME2(0) NOT NULL,
        CONSTRAINT PK_GtfsFeedImport PRIMARY KEY (agency_code),
        CONSTRAINT CK_GtfsFeedImport_Agency CHECK (agency_code IN (N'ztm', N'pks'))
    );
END;
GO

IF OBJECT_ID(N'dbo.Agency', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Agency (
        agency_code NVARCHAR(10) NOT NULL,
        agency_name NVARCHAR(100) NOT NULL,
        CONSTRAINT PK_Agency PRIMARY KEY (agency_code)
    );
END;
GO

IF OBJECT_ID(N'dbo.GtfsRoute', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.GtfsRoute (
        agency_code NVARCHAR(10) NOT NULL,
        route_id NVARCHAR(200) NOT NULL,
        short_name NVARCHAR(100) NOT NULL,
        long_name NVARCHAR(300) NOT NULL,
        route_color CHAR(7) NULL,
        text_color CHAR(7) NULL,
        route_type INT NOT NULL,
        CONSTRAINT PK_GtfsRoute PRIMARY KEY (agency_code, route_id),
        CONSTRAINT FK_GtfsRoute_Agency FOREIGN KEY (agency_code) REFERENCES dbo.Agency (agency_code)
    );
END;
GO

IF OBJECT_ID(N'dbo.GtfsStop', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.GtfsStop (
        agency_code NVARCHAR(10) NOT NULL,
        stop_id NVARCHAR(200) NOT NULL,
        stop_name NVARCHAR(300) NOT NULL,
        stop_code NVARCHAR(100) NOT NULL,
        latitude FLOAT NOT NULL,
        longitude FLOAT NOT NULL,
        CONSTRAINT PK_GtfsStop PRIMARY KEY (agency_code, stop_id),
        CONSTRAINT FK_GtfsStop_Agency FOREIGN KEY (agency_code) REFERENCES dbo.Agency (agency_code)
    );
END;
GO

IF OBJECT_ID(N'dbo.GtfsService', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.GtfsService (
        agency_code NVARCHAR(10) NOT NULL,
        service_id NVARCHAR(200) NOT NULL,
        CONSTRAINT PK_GtfsService PRIMARY KEY (agency_code, service_id),
        CONSTRAINT FK_GtfsService_Agency FOREIGN KEY (agency_code) REFERENCES dbo.Agency (agency_code)
    );
END;
GO

IF OBJECT_ID(N'dbo.GtfsServiceCalendar', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.GtfsServiceCalendar (
        agency_code NVARCHAR(10) NOT NULL,
        service_id NVARCHAR(200) NOT NULL,
        monday BIT NOT NULL,
        tuesday BIT NOT NULL,
        wednesday BIT NOT NULL,
        thursday BIT NOT NULL,
        friday BIT NOT NULL,
        saturday BIT NOT NULL,
        sunday BIT NOT NULL,
        start_date CHAR(8) NOT NULL,
        end_date CHAR(8) NOT NULL,
        CONSTRAINT PK_GtfsServiceCalendar PRIMARY KEY (agency_code, service_id),
        CONSTRAINT FK_GtfsServiceCalendar_Service FOREIGN KEY (agency_code, service_id)
            REFERENCES dbo.GtfsService (agency_code, service_id)
    );
END;
GO

IF OBJECT_ID(N'dbo.GtfsServiceException', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.GtfsServiceException (
        agency_code NVARCHAR(10) NOT NULL,
        service_id NVARCHAR(200) NOT NULL,
        service_date CHAR(8) NOT NULL,
        exception_type TINYINT NOT NULL,
        CONSTRAINT PK_GtfsServiceException PRIMARY KEY (agency_code, service_id, service_date),
        CONSTRAINT CK_GtfsServiceException_Type CHECK (exception_type IN (1, 2)),
        CONSTRAINT FK_GtfsServiceException_Service FOREIGN KEY (agency_code, service_id)
            REFERENCES dbo.GtfsService (agency_code, service_id)
    );
END;
GO

IF OBJECT_ID(N'dbo.GtfsShape', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.GtfsShape (
        agency_code NVARCHAR(10) NOT NULL,
        shape_id NVARCHAR(200) NOT NULL,
        CONSTRAINT PK_GtfsShape PRIMARY KEY (agency_code, shape_id),
        CONSTRAINT FK_GtfsShape_Agency FOREIGN KEY (agency_code) REFERENCES dbo.Agency (agency_code)
    );
END;
GO

IF OBJECT_ID(N'dbo.GtfsShapePoint', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.GtfsShapePoint (
        agency_code NVARCHAR(10) NOT NULL,
        shape_id NVARCHAR(200) NOT NULL,
        point_sequence INT NOT NULL,
        latitude FLOAT NOT NULL,
        longitude FLOAT NOT NULL,
        CONSTRAINT PK_GtfsShapePoint PRIMARY KEY (agency_code, shape_id, point_sequence),
        CONSTRAINT FK_GtfsShapePoint_Shape FOREIGN KEY (agency_code, shape_id)
            REFERENCES dbo.GtfsShape (agency_code, shape_id)
    );
END;
GO

IF OBJECT_ID(N'dbo.GtfsTrip', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.GtfsTrip (
        agency_code NVARCHAR(10) NOT NULL,
        trip_id NVARCHAR(200) NOT NULL,
        route_id NVARCHAR(200) NOT NULL,
        service_id NVARCHAR(200) NOT NULL,
        headsign NVARCHAR(300) NOT NULL,
        direction_id SMALLINT NULL,
        shape_id NVARCHAR(200) NULL,
        block_id NVARCHAR(100) NULL,
        brigade NVARCHAR(100) NULL,
        CONSTRAINT PK_GtfsTrip PRIMARY KEY (agency_code, trip_id),
        CONSTRAINT FK_GtfsTrip_Route FOREIGN KEY (agency_code, route_id)
            REFERENCES dbo.GtfsRoute (agency_code, route_id),
        CONSTRAINT FK_GtfsTrip_Service FOREIGN KEY (agency_code, service_id)
            REFERENCES dbo.GtfsService (agency_code, service_id),
        CONSTRAINT FK_GtfsTrip_Shape FOREIGN KEY (agency_code, shape_id)
            REFERENCES dbo.GtfsShape (agency_code, shape_id)
    );
END;
GO

IF OBJECT_ID(N'dbo.GtfsStopTime', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.GtfsStopTime (
        agency_code NVARCHAR(10) NOT NULL,
        trip_id NVARCHAR(200) NOT NULL,
        stop_sequence INT NOT NULL,
        stop_id NVARCHAR(200) NOT NULL,
        arrival_seconds INT NOT NULL,
        departure_seconds INT NOT NULL,
        CONSTRAINT PK_GtfsStopTime PRIMARY KEY (agency_code, trip_id, stop_sequence),
        CONSTRAINT FK_GtfsStopTime_Trip FOREIGN KEY (agency_code, trip_id)
            REFERENCES dbo.GtfsTrip (agency_code, trip_id),
        CONSTRAINT FK_GtfsStopTime_Stop FOREIGN KEY (agency_code, stop_id)
            REFERENCES dbo.GtfsStop (agency_code, stop_id)
    );
END;
GO

IF OBJECT_ID(N'dbo.GtfsFeedImport', N'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_GtfsFeedImport_Agency')
BEGIN
    ALTER TABLE dbo.GtfsFeedImport
        ADD CONSTRAINT FK_GtfsFeedImport_Agency FOREIGN KEY (agency_code)
            REFERENCES dbo.Agency (agency_code);
END;
GO

IF NOT EXISTS (SELECT 1 FROM dbo.Agency WHERE agency_code = N'ztm')
    INSERT INTO dbo.Agency (agency_code, agency_name) VALUES (N'ztm', N'ZTM Rzeszów');
IF NOT EXISTS (SELECT 1 FROM dbo.Agency WHERE agency_code = N'pks')
    INSERT INTO dbo.Agency (agency_code, agency_name) VALUES (N'pks', N'PKS Rzeszów');
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_GtfsStopTime_Stop' AND object_id = OBJECT_ID(N'dbo.GtfsStopTime'))
    CREATE INDEX IX_GtfsStopTime_Stop ON dbo.GtfsStopTime (agency_code, stop_id, trip_id, stop_sequence);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_GtfsTrip_Route' AND object_id = OBJECT_ID(N'dbo.GtfsTrip'))
    CREATE INDEX IX_GtfsTrip_Route ON dbo.GtfsTrip (agency_code, route_id, service_id);
GO

IF OBJECT_ID(N'dbo.AppUser', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.AppUser (
        user_id UNIQUEIDENTIFIER NOT NULL,
        email NVARCHAR(320) NOT NULL,
        display_name NVARCHAR(100) NOT NULL,
        is_admin BIT NOT NULL CONSTRAINT DF_AppUser_IsAdmin DEFAULT (0),
        created_at DATETIME2(0) NOT NULL CONSTRAINT DF_AppUser_CreatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_AppUser PRIMARY KEY (user_id),
        CONSTRAINT UQ_AppUser_Email UNIQUE (email)
    );
END;
GO

IF OBJECT_ID(N'dbo.LocalCredential', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.LocalCredential (
        user_id UNIQUEIDENTIFIER NOT NULL,
        password_hash NVARCHAR(300) NOT NULL,
        updated_at DATETIME2(0) NOT NULL CONSTRAINT DF_LocalCredential_UpdatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_LocalCredential PRIMARY KEY (user_id),
        CONSTRAINT FK_LocalCredential_AppUser FOREIGN KEY (user_id) REFERENCES dbo.AppUser (user_id)
    );
END;
GO

IF OBJECT_ID(N'dbo.ExternalIdentity', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ExternalIdentity (
        provider NVARCHAR(30) NOT NULL,
        provider_subject NVARCHAR(255) NOT NULL,
        user_id UNIQUEIDENTIFIER NOT NULL,
        created_at DATETIME2(0) NOT NULL CONSTRAINT DF_ExternalIdentity_CreatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_ExternalIdentity PRIMARY KEY (provider, provider_subject),
        CONSTRAINT FK_ExternalIdentity_AppUser FOREIGN KEY (user_id) REFERENCES dbo.AppUser (user_id),
        CONSTRAINT CK_ExternalIdentity_Provider CHECK (provider IN (N'google'))
    );
END;
GO

IF OBJECT_ID(N'dbo.AuthSession', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.AuthSession (
        session_hash CHAR(64) NOT NULL,
        user_id UNIQUEIDENTIFIER NOT NULL,
        created_at DATETIME2(0) NOT NULL CONSTRAINT DF_AuthSession_CreatedAt DEFAULT (SYSUTCDATETIME()),
        expires_at DATETIME2(0) NOT NULL,
        CONSTRAINT PK_AuthSession PRIMARY KEY (session_hash),
        CONSTRAINT FK_AuthSession_AppUser FOREIGN KEY (user_id) REFERENCES dbo.AppUser (user_id)
    );
END;
GO

IF OBJECT_ID(N'dbo.OAuthState', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.OAuthState (
        state_hash CHAR(64) NOT NULL,
        provider NVARCHAR(30) NOT NULL,
        code_verifier NVARCHAR(128) NOT NULL,
        return_to NVARCHAR(2048) NOT NULL,
        expires_at DATETIME2(0) NOT NULL,
        CONSTRAINT PK_OAuthState PRIMARY KEY (state_hash),
        CONSTRAINT CK_OAuthState_Provider CHECK (provider IN (N'google'))
    );
END;
GO

IF OBJECT_ID(N'dbo.EmailChallenge', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.EmailChallenge (
        challenge_id UNIQUEIDENTIFIER NOT NULL,
        email NVARCHAR(320) NULL,
        purpose VARCHAR(20) NOT NULL,
        user_id UNIQUEIDENTIFIER NULL,
        code_hash CHAR(64) NOT NULL,
        created_at DATETIME2(0) NOT NULL CONSTRAINT DF_EmailChallenge_CreatedAt DEFAULT (SYSUTCDATETIME()),
        last_sent_at DATETIME2(0) NOT NULL CONSTRAINT DF_EmailChallenge_LastSentAt DEFAULT (SYSUTCDATETIME()),
        expires_at DATETIME2(0) NOT NULL,
        attempts TINYINT NOT NULL CONSTRAINT DF_EmailChallenge_Attempts DEFAULT (0),
        CONSTRAINT PK_EmailChallenge PRIMARY KEY (challenge_id),
        CONSTRAINT FK_EmailChallenge_AppUser FOREIGN KEY (user_id) REFERENCES dbo.AppUser (user_id),
        CONSTRAINT CK_EmailChallenge_Purpose CHECK (purpose IN ('verify_email', 'password_reset', 'delete_account')),
        CONSTRAINT CK_EmailChallenge_Attempts CHECK (attempts <= 5),
        CONSTRAINT CK_EmailChallenge_User CHECK (
            (purpose = 'verify_email' AND email IS NOT NULL AND user_id IS NULL)
            OR (purpose <> 'verify_email' AND email IS NULL AND user_id IS NOT NULL)
        )
    );
END;
GO

IF OBJECT_ID(N'dbo.EmailChallenge', N'U') IS NOT NULL
BEGIN
    IF EXISTS (
        SELECT 1 FROM sys.key_constraints
        WHERE name = N'UQ_EmailChallenge_EmailPurpose'
          AND parent_object_id = OBJECT_ID(N'dbo.EmailChallenge')
    )
        ALTER TABLE dbo.EmailChallenge DROP CONSTRAINT UQ_EmailChallenge_EmailPurpose;

    IF EXISTS (
        SELECT 1 FROM sys.columns
        WHERE object_id = OBJECT_ID(N'dbo.EmailChallenge')
          AND name = N'email'
          AND is_nullable = 0
    )
        ALTER TABLE dbo.EmailChallenge ALTER COLUMN email NVARCHAR(320) NULL;

    IF EXISTS (
        SELECT 1 FROM sys.check_constraints
        WHERE name = N'CK_EmailChallenge_User'
          AND parent_object_id = OBJECT_ID(N'dbo.EmailChallenge')
    )
        ALTER TABLE dbo.EmailChallenge DROP CONSTRAINT CK_EmailChallenge_User;

    ALTER TABLE dbo.EmailChallenge ADD CONSTRAINT CK_EmailChallenge_User CHECK (
        (purpose = 'verify_email' AND email IS NOT NULL AND user_id IS NULL)
        OR (purpose <> 'verify_email' AND email IS NULL AND user_id IS NOT NULL)
    );

    IF NOT EXISTS (
        SELECT 1 FROM sys.check_constraints
        WHERE name = N'CK_EmailChallenge_Attempts'
          AND parent_object_id = OBJECT_ID(N'dbo.EmailChallenge')
    )
        ALTER TABLE dbo.EmailChallenge ADD CONSTRAINT CK_EmailChallenge_Attempts CHECK (attempts <= 5);
END;
GO

IF OBJECT_ID(N'dbo.PendingRegistration', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.PendingRegistration (
        challenge_id UNIQUEIDENTIFIER NOT NULL,
        display_name NVARCHAR(100) NOT NULL,
        password_hash NVARCHAR(300) NOT NULL,
        CONSTRAINT PK_PendingRegistration PRIMARY KEY (challenge_id),
        CONSTRAINT FK_PendingRegistration_EmailChallenge FOREIGN KEY (challenge_id)
            REFERENCES dbo.EmailChallenge (challenge_id) ON DELETE CASCADE
    );
END;
GO

IF OBJECT_ID(N'dbo.UserFavorites', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.UserFavorites (
        user_id UNIQUEIDENTIFIER NOT NULL,
        favorites NVARCHAR(MAX) NOT NULL,
        updated_at DATETIME2(0) NOT NULL CONSTRAINT DF_UserFavorites_UpdatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_UserFavorites PRIMARY KEY (user_id),
        CONSTRAINT FK_UserFavorites_AppUser FOREIGN KEY (user_id)
            REFERENCES dbo.AppUser (user_id) ON DELETE CASCADE
    );
END;
GO

IF OBJECT_ID(N'dbo.FlightFare', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.FlightFare (
        fare_id BIGINT IDENTITY(1,1) NOT NULL,
        airline VARCHAR(16) NOT NULL,
        from_airport CHAR(3) NOT NULL,
        to_airport CHAR(3) NOT NULL,
        flight_day DATE NOT NULL,
        departure_local VARCHAR(16) NULL,
        arrival_local VARCHAR(16) NULL,
        flight_number VARCHAR(16) NULL,
        price DECIMAL(10,2) NOT NULL,
        currency CHAR(3) NULL,
        price_pln DECIMAL(10,2) NOT NULL,
        seats_left INT NULL,
        price_type VARCHAR(8) NOT NULL,
        source VARCHAR(40) NOT NULL,
        collected_at DATETIME2(0) NOT NULL,
        CONSTRAINT PK_FlightFare PRIMARY KEY (fare_id)
    );
    CREATE INDEX IX_FlightFare_Day ON dbo.FlightFare (flight_day, from_airport, to_airport);
END;
GO

IF OBJECT_ID(N'dbo.FlightNetwork', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.FlightNetwork (
        network_id TINYINT NOT NULL CONSTRAINT DF_FlightNetwork_Id DEFAULT (1),
        network NVARCHAR(MAX) NOT NULL,
        updated_at DATETIME2(0) NOT NULL,
        CONSTRAINT PK_FlightNetwork PRIMARY KEY (network_id),
        CONSTRAINT CK_FlightNetwork_OneRow CHECK (network_id = 1)
    );
END;
GO

IF OBJECT_ID(N'dbo.AppSetting', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.AppSetting (
        setting_key NVARCHAR(64) NOT NULL,
        setting_value NVARCHAR(4000) NOT NULL,
        updated_at DATETIME2(0) NOT NULL,
        CONSTRAINT PK_AppSetting PRIMARY KEY (setting_key)
    );
END;
GO

IF OBJECT_ID(N'dbo.DataSnapshot', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.DataSnapshot (
        snapshot_key NVARCHAR(64) NOT NULL,
        content_type NVARCHAR(64) NOT NULL,
        etag CHAR(34) NOT NULL,
        body VARBINARY(MAX) NOT NULL,
        fetched_at DATETIME2(0) NOT NULL,
        CONSTRAINT PK_DataSnapshot PRIMARY KEY (snapshot_key)
    );
END;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_AuthSession_User' AND object_id = OBJECT_ID(N'dbo.AuthSession'))
    CREATE INDEX IX_AuthSession_User ON dbo.AuthSession (user_id, expires_at);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_OAuthState_Expiry' AND object_id = OBJECT_ID(N'dbo.OAuthState'))
    CREATE INDEX IX_OAuthState_Expiry ON dbo.OAuthState (expires_at);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_EmailChallenge_Expiry' AND object_id = OBJECT_ID(N'dbo.EmailChallenge'))
    CREATE INDEX IX_EmailChallenge_Expiry ON dbo.EmailChallenge (expires_at);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_EmailChallenge_EmailPurpose' AND object_id = OBJECT_ID(N'dbo.EmailChallenge'))
    CREATE UNIQUE INDEX UX_EmailChallenge_EmailPurpose ON dbo.EmailChallenge (email, purpose) WHERE email IS NOT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_EmailChallenge_UserPurpose' AND object_id = OBJECT_ID(N'dbo.EmailChallenge'))
    CREATE UNIQUE INDEX UX_EmailChallenge_UserPurpose ON dbo.EmailChallenge (user_id, purpose) WHERE user_id IS NOT NULL;
GO

IF OBJECT_ID(N'dbo.PriceAlert', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.PriceAlert (
        alert_id UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_PriceAlert_Id DEFAULT (NEWID()),
        user_id UNIQUEIDENTIFIER NOT NULL,
        from_airport CHAR(3) NOT NULL,
        to_airport CHAR(3) NOT NULL,
        depart_day DATE NOT NULL,
        return_day DATE NULL,
        airline VARCHAR(16) NULL,
        max_price_pln DECIMAL(10,2) NOT NULL,
        every_hours INT NOT NULL,
        label NVARCHAR(200) NULL,
        last_price_pln DECIMAL(10,2) NULL,
        last_checked_at DATETIME2(0) NULL,
        last_scan_at DATETIME2(0) NULL,
        notified_price_pln DECIMAL(10,2) NULL,
        notified_at DATETIME2(0) NULL,
        created_at DATETIME2(0) NOT NULL CONSTRAINT DF_PriceAlert_CreatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_PriceAlert PRIMARY KEY (alert_id),
        CONSTRAINT FK_PriceAlert_AppUser FOREIGN KEY (user_id)
            REFERENCES dbo.AppUser (user_id) ON DELETE CASCADE,
        CONSTRAINT CK_PriceAlert_Every CHECK (every_hours BETWEEN 1 AND 720),
        CONSTRAINT CK_PriceAlert_Price CHECK (max_price_pln > 0)
    );
    CREATE INDEX IX_PriceAlert_User ON dbo.PriceAlert (user_id);
    CREATE INDEX IX_PriceAlert_Day ON dbo.PriceAlert (depart_day);
END;
GO

-- Price alerts: the first price seen (to show how the price moved since the alert was set) and every change of the
-- alert's price (route out + back, cheapest), for the trail in the app. Ticket prices themselves are kept in
-- dbo.FlightPriceHistory.
IF COL_LENGTH(N'dbo.PriceAlert', N'first_price_pln') IS NULL
    ALTER TABLE dbo.PriceAlert ADD first_price_pln DECIMAL(10,2) NULL, first_price_at DATETIME2(0) NULL;
GO
UPDATE dbo.PriceAlert SET first_price_pln = last_price_pln, first_price_at = COALESCE(last_checked_at, created_at)
WHERE first_price_pln IS NULL AND last_price_pln IS NOT NULL;
GO
-- The departure times of the chosen flights ('17:35'); without them an alert follows the day's cheapest ticket.
IF COL_LENGTH(N'dbo.PriceAlert', N'depart_time') IS NULL
    ALTER TABLE dbo.PriceAlert ADD depart_time CHAR(5) NULL, return_time CHAR(5) NULL;
GO
-- The return flight when it is not simply the way back (out to LTN, home from STN) or is sold by another airline.
-- NULL: the reverse of the outbound route, the same airline.
IF COL_LENGTH(N'dbo.PriceAlert', N'return_from') IS NULL
    ALTER TABLE dbo.PriceAlert ADD return_from CHAR(3) NULL, return_to CHAR(3) NULL, return_airline VARCHAR(16) NULL;
GO
IF OBJECT_ID(N'dbo.PriceAlertPrice', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.PriceAlertPrice (
        price_id BIGINT IDENTITY(1,1) NOT NULL,
        alert_id UNIQUEIDENTIFIER NOT NULL,
        price_pln DECIMAL(10,2) NULL,
        checked_at DATETIME2(0) NOT NULL CONSTRAINT DF_PriceAlertPrice_At DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_PriceAlertPrice PRIMARY KEY (price_id),
        CONSTRAINT FK_PriceAlertPrice_Alert FOREIGN KEY (alert_id) REFERENCES dbo.PriceAlert (alert_id) ON DELETE CASCADE
    );
    CREATE INDEX IX_PriceAlertPrice_Alert ON dbo.PriceAlertPrice (alert_id, checked_at);
END;
GO

IF OBJECT_ID(N'dbo.FlightPriceHistory', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.FlightPriceHistory (
        history_id BIGINT IDENTITY(1,1) NOT NULL,
        airline VARCHAR(16) NOT NULL,
        from_airport CHAR(3) NOT NULL,
        to_airport CHAR(3) NOT NULL,
        flight_day DATE NOT NULL,
        departure_local VARCHAR(16) NULL,
        arrival_local VARCHAR(16) NULL,
        flight_number VARCHAR(16) NULL,
        price DECIMAL(10,2) NOT NULL,
        currency CHAR(3) NULL,
        price_pln DECIMAL(10,2) NOT NULL,
        seats_left INT NULL,
        price_type VARCHAR(8) NOT NULL,
        source VARCHAR(40) NOT NULL,
        collected_at DATETIME2(0) NOT NULL,
        recorded_at DATETIME2(0) NOT NULL CONSTRAINT DF_FlightPriceHistory_RecordedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_FlightPriceHistory PRIMARY KEY (history_id)
    );
    CREATE INDEX IX_FlightPriceHistory_Route ON dbo.FlightPriceHistory (from_airport, to_airport, flight_day, collected_at);
END;
GO

IF OBJECT_ID(N'dbo.UserPreference', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.UserPreference (
        user_id UNIQUEIDENTIFIER NOT NULL,
        preferences NVARCHAR(MAX) NOT NULL,
        updated_at DATETIME2(0) NOT NULL CONSTRAINT DF_UserPreference_UpdatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_UserPreference PRIMARY KEY (user_id),
        CONSTRAINT FK_UserPreference_AppUser FOREIGN KEY (user_id) REFERENCES dbo.AppUser (user_id) ON DELETE CASCADE
    );
END;
GO

-- How to get from each Ryanair / Wizz Air airport to its city: pickup point, route, fare. Seeded from data/airport-transfers.csv.
IF OBJECT_ID(N'dbo.AirportTransfer', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.AirportTransfer (
        iata CHAR(3) NOT NULL,
        city NVARCHAR(80) NOT NULL,
        country NVARCHAR(60) NOT NULL,
        airport NVARCHAR(160) NOT NULL,
        ryanair BIT NOT NULL,
        wizz BIT NOT NULL,
        pickup NVARCHAR(160) NOT NULL,
        pickup_lat DECIMAL(9, 6) NOT NULL,
        pickup_lon DECIMAL(9, 6) NOT NULL,
        pickup_precision NVARCHAR(10) NOT NULL,
        mode NVARCHAR(10) NOT NULL,
        route NVARCHAR(400) NOT NULL,
        fare NVARCHAR(200) NOT NULL,
        fare_eur DECIMAL(7, 2) NULL,
        walk NVARCHAR(400) NOT NULL,
        gtfs NVARCHAR(12) NOT NULL,
        airport_lat DECIMAL(9, 6) NOT NULL,
        airport_lon DECIMAL(9, 6) NOT NULL,
        updated_at DATETIME2(0) NOT NULL,
        CONSTRAINT PK_AirportTransfer PRIMARY KEY (iata)
    );
END;
GO

-- Reviewed price of each way from the airport into town (data/airport-fares.csv), copied in when the file changes.
IF OBJECT_ID(N'dbo.AirportFare', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.AirportFare (
        iata CHAR(3) NOT NULL,
        position INT NOT NULL,
        name NVARCHAR(120) NOT NULL,
        match NVARCHAR(200) NOT NULL,
        mode NVARCHAR(10) NOT NULL,
        fare NVARCHAR(200) NOT NULL,
        fare_eur DECIMAL(7,2) NULL,
        note NVARCHAR(400) NOT NULL,
        checked NVARCHAR(20) NOT NULL,
        source NVARCHAR(300) NOT NULL,
        updated_at DATETIME2(0) NOT NULL,
        CONSTRAINT PK_AirportFare PRIMARY KEY (iata, position)
    );
END;
GO

-- Where the airport list's fare was checked, and the typical ride time of each reviewed way into town.
IF COL_LENGTH(N'dbo.AirportTransfer', N'fare_source') IS NULL
    ALTER TABLE dbo.AirportTransfer ADD fare_source NVARCHAR(300) NULL;
GO
IF COL_LENGTH(N'dbo.AirportFare', N'minutes') IS NULL
    ALTER TABLE dbo.AirportFare ADD minutes INT NULL;
GO

-- Photos taken on a trip (mobile camera or gallery). The files live in a private ADLS Gen2 file system; this table
-- keeps who owns them, which saved trip (the favourite's tid) they belong to and how far a resumable upload got.
IF OBJECT_ID(N'dbo.TripPhoto', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.TripPhoto (
        photo_id UNIQUEIDENTIFIER NOT NULL,
        user_id UNIQUEIDENTIFIER NOT NULL,
        trip_id VARCHAR(24) NOT NULL,
        storage_path NVARCHAR(400) NOT NULL,
        content_type VARCHAR(40) NOT NULL,
        size_bytes BIGINT NOT NULL,
        received_bytes BIGINT NOT NULL CONSTRAINT DF_TripPhoto_Received DEFAULT (0),
        sha256 CHAR(64) NULL,
        status VARCHAR(12) NOT NULL CONSTRAINT DF_TripPhoto_Status DEFAULT ('uploading'),
        caption NVARCHAR(200) NULL,
        taken_at DATETIME2(0) NULL,
        created_at DATETIME2(0) NOT NULL CONSTRAINT DF_TripPhoto_CreatedAt DEFAULT (SYSUTCDATETIME()),
        completed_at DATETIME2(0) NULL,
        CONSTRAINT PK_TripPhoto PRIMARY KEY (photo_id),
        CONSTRAINT FK_TripPhoto_AppUser FOREIGN KEY (user_id) REFERENCES dbo.AppUser (user_id) ON DELETE CASCADE,
        CONSTRAINT CK_TripPhoto_Status CHECK (status IN ('uploading', 'ready')),
        CONSTRAINT CK_TripPhoto_Size CHECK (size_bytes > 0 AND received_bytes >= 0 AND received_bytes <= size_bytes)
    );
    CREATE INDEX IX_TripPhoto_UserTrip ON dbo.TripPhoto (user_id, trip_id);
END;
GO

-- The sightseeing place (Plan zwiedzania) a photo was taken at, so the trip's photos can be grouped by place.
IF COL_LENGTH(N'dbo.TripPhoto', N'place_id') IS NULL
    ALTER TABLE dbo.TripPhoto ADD place_id VARCHAR(40) NULL, place_name NVARCHAR(160) NULL;
GO

-- A trip photo its owner shows to another registered user. The photo stays on the owner's account; the other person may
-- only look at it and save a copy. Deleting the photo deletes these rows. No foreign key on recipient_user_id (see
-- TripShare): queries join AppUser, and deleting an account removes its rows (src/auth.js).
IF OBJECT_ID(N'dbo.TripPhotoShare', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.TripPhotoShare (
        photo_id UNIQUEIDENTIFIER NOT NULL,
        recipient_user_id UNIQUEIDENTIFIER NOT NULL,
        created_at DATETIME2(0) NOT NULL CONSTRAINT DF_TripPhotoShare_CreatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_TripPhotoShare PRIMARY KEY (photo_id, recipient_user_id),
        CONSTRAINT FK_TripPhotoShare_Photo FOREIGN KEY (photo_id) REFERENCES dbo.TripPhoto (photo_id) ON DELETE CASCADE
    );
    CREATE INDEX IX_TripPhotoShare_Recipient ON dbo.TripPhotoShare (recipient_user_id);
END;
GO

-- A saved trip (the owner's favourite with this tid) shared with other registered users. Members see it read-only.
-- No foreign key on member_user_id: deleting a member's account must not be blocked; queries join AppUser instead.
IF OBJECT_ID(N'dbo.TripShare', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.TripShare (
        owner_user_id UNIQUEIDENTIFIER NOT NULL,
        trip_id VARCHAR(24) NOT NULL,
        member_user_id UNIQUEIDENTIFIER NOT NULL,
        created_at DATETIME2(0) NOT NULL CONSTRAINT DF_TripShare_CreatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_TripShare PRIMARY KEY (owner_user_id, trip_id, member_user_id),
        CONSTRAINT FK_TripShare_Owner FOREIGN KEY (owner_user_id) REFERENCES dbo.AppUser (user_id) ON DELETE CASCADE
    );
    CREATE INDEX IX_TripShare_Member ON dbo.TripShare (member_user_id);
END;
GO

-- Invitations: a shared trip waits for the invited person's answer. Rows from before invitations count as accepted.
IF COL_LENGTH(N'dbo.TripShare', N'status') IS NULL
    ALTER TABLE dbo.TripShare ADD status VARCHAR(10) NOT NULL CONSTRAINT DF_TripShare_Status DEFAULT ('accepted') WITH VALUES;
GO
IF COL_LENGTH(N'dbo.TripShare', N'owner_location') IS NULL
    ALTER TABLE dbo.TripShare ADD owner_location BIT NOT NULL CONSTRAINT DF_TripShare_OwnerLocation DEFAULT (0) WITH VALUES,
        member_location BIT NOT NULL CONSTRAINT DF_TripShare_MemberLocation DEFAULT (0) WITH VALUES,
        responded_at DATETIME2(0) NULL;
GO
IF OBJECT_ID(N'dbo.CK_TripShare_Status', N'C') IS NULL
    ALTER TABLE dbo.TripShare ADD CONSTRAINT CK_TripShare_Status CHECK (status IN ('pending', 'accepted', 'declined'));
GO

-- Invitations to a trip for people without an account yet (src/trip-invites.js): an e-mail address and a link,
-- /invite/<token>. Signing in with that address, or adding the trip from the link, turns it into a TripShare row.
IF OBJECT_ID(N'dbo.TripInvite', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.TripInvite (
        token VARCHAR(43) COLLATE Latin1_General_100_BIN2 NOT NULL CONSTRAINT PK_TripInvite PRIMARY KEY,
        owner_user_id UNIQUEIDENTIFIER NOT NULL,
        trip_id VARCHAR(24) NOT NULL,
        email NVARCHAR(320) NOT NULL,
        owner_location BIT NOT NULL CONSTRAINT DF_TripInvite_OwnerLocation DEFAULT (0),
        created_at DATETIME2(0) NOT NULL CONSTRAINT DF_TripInvite_CreatedAt DEFAULT (SYSUTCDATETIME()),
        expires_at DATETIME2(0) NOT NULL,
        emailed_at DATETIME2(0) NULL,
        claimed_by UNIQUEIDENTIFIER NULL,
        CONSTRAINT UQ_TripInvite_Person UNIQUE (owner_user_id, trip_id, email),
        CONSTRAINT FK_TripInvite_Owner FOREIGN KEY (owner_user_id) REFERENCES dbo.AppUser (user_id) ON DELETE CASCADE
    );
    CREATE INDEX IX_TripInvite_Email ON dbo.TripInvite (email);
END;
GO

-- Who may see a participant's live location: a row per (person sharing, person allowed to see), set only by the person
-- sharing. Nobody sees a position without such a row, so location is shared with chosen people, never with "everyone".
IF OBJECT_ID(N'dbo.TripLocationViewer', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.TripLocationViewer (
        owner_user_id UNIQUEIDENTIFIER NOT NULL,
        trip_id VARCHAR(24) NOT NULL,
        user_id UNIQUEIDENTIFIER NOT NULL,
        viewer_user_id UNIQUEIDENTIFIER NOT NULL,
        created_at DATETIME2(0) NOT NULL CONSTRAINT DF_TripLocationViewer_CreatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_TripLocationViewer PRIMARY KEY (owner_user_id, trip_id, user_id, viewer_user_id),
        CONSTRAINT FK_TripLocationViewer_Owner FOREIGN KEY (owner_user_id) REFERENCES dbo.AppUser (user_id) ON DELETE CASCADE
    );
END;
GO

-- Live location of a trip participant: only while that participant has switched sharing on for this trip, and only
-- until `until` (the day after the trip at the latest). One row per person and trip; the last position replaces the old one.
IF OBJECT_ID(N'dbo.TripLocation', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.TripLocation (
        owner_user_id UNIQUEIDENTIFIER NOT NULL,
        trip_id VARCHAR(24) NOT NULL,
        user_id UNIQUEIDENTIFIER NOT NULL,
        sharing BIT NOT NULL CONSTRAINT DF_TripLocation_Sharing DEFAULT (0),
        until DATETIME2(0) NULL,
        lat DECIMAL(9, 6) NULL,
        lon DECIMAL(9, 6) NULL,
        accuracy_m INT NULL,
        recorded_at DATETIME2(0) NULL,
        CONSTRAINT PK_TripLocation PRIMARY KEY (owner_user_id, trip_id, user_id),
        CONSTRAINT FK_TripLocation_Owner FOREIGN KEY (owner_user_id) REFERENCES dbo.AppUser (user_id) ON DELETE CASCADE
    );
END;
GO

-- Where a participant has been while sharing (src/trip-trail.js): a new row at most every 15 minutes and at least 300 m
-- away; seen_at moves on while they stay there. Deleted when the person stops sharing or switches history off, and the
-- day after the trip. No foreign key on user_id, as in TripLocation: deleting an account removes its rows (src/auth.js).
IF OBJECT_ID(N'dbo.TripLocationPoint', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.TripLocationPoint (
        point_id BIGINT IDENTITY(1, 1) NOT NULL CONSTRAINT PK_TripLocationPoint PRIMARY KEY,
        owner_user_id UNIQUEIDENTIFIER NOT NULL,
        trip_id VARCHAR(24) NOT NULL,
        user_id UNIQUEIDENTIFIER NOT NULL,
        lat DECIMAL(9, 6) NOT NULL,
        lon DECIMAL(9, 6) NOT NULL,
        accuracy_m INT NULL,
        arrived_at DATETIME2(0) NOT NULL,
        seen_at DATETIME2(0) NOT NULL,
        CONSTRAINT FK_TripLocationPoint_Owner FOREIGN KEY (owner_user_id) REFERENCES dbo.AppUser (user_id) ON DELETE CASCADE
    );
    CREATE INDEX IX_TripLocationPoint_Person ON dbo.TripLocationPoint (owner_user_id, trip_id, user_id, arrived_at);
    CREATE INDEX IX_TripLocationPoint_User ON dbo.TripLocationPoint (user_id);
END;
GO

-- AI sightseeing plans: the last plan Claude proposed for one city of a saved trip (the favourite's tid), with the
-- preferences it was made for. Proposing again replaces it.
IF OBJECT_ID(N'dbo.TripAiPlan', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.TripAiPlan (
        user_id UNIQUEIDENTIFIER NOT NULL,
        trip_id VARCHAR(24) NOT NULL,
        city NVARCHAR(120) NOT NULL,
        [plan] NVARCHAR(MAX) NOT NULL,  -- PLAN is a reserved word in T-SQL
        model VARCHAR(60) NOT NULL,
        created_at DATETIME2(0) NOT NULL CONSTRAINT DF_TripAiPlan_CreatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_TripAiPlan PRIMARY KEY (user_id, trip_id, city),
        CONSTRAINT FK_TripAiPlan_AppUser FOREIGN KEY (user_id) REFERENCES dbo.AppUser (user_id) ON DELETE CASCADE
    );
END;
GO

-- Web Push: one row per device or browser that allowed notifications (src/push.js). The endpoint is the push service
-- URL given by the browser; p256dh and auth are its public encryption keys, not secrets of the user.
IF OBJECT_ID(N'dbo.PushSubscription', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.PushSubscription (
        endpoint_hash CHAR(64) NOT NULL,
        user_id UNIQUEIDENTIFIER NOT NULL,
        endpoint NVARCHAR(1000) NOT NULL,
        p256dh VARCHAR(200) NOT NULL,
        auth VARCHAR(100) NOT NULL,
        created_at DATETIME2(0) NOT NULL CONSTRAINT DF_PushSubscription_CreatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_PushSubscription PRIMARY KEY (endpoint_hash),
        CONSTRAINT FK_PushSubscription_AppUser FOREIGN KEY (user_id) REFERENCES dbo.AppUser (user_id) ON DELETE CASCADE
    );
    CREATE INDEX IX_PushSubscription_User ON dbo.PushSubscription (user_id);
END;
GO

-- Trip calendar (src/calendar.js): days a traveller blocks, either days off that are free for travel ("off") or days
-- that are taken ("busy"). Same shape as Podavo Clean's dbo.BusyBlock (start, end, note), with whole days.
IF OBJECT_ID(N'dbo.CalendarBlock', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.CalendarBlock (
        user_id UNIQUEIDENTIFIER NOT NULL,
        block_id VARCHAR(24) NOT NULL,
        starts_on DATE NOT NULL,
        ends_on DATE NOT NULL,
        kind VARCHAR(8) NOT NULL,
        note NVARCHAR(200) NULL,
        updated_at DATETIME2(0) NOT NULL CONSTRAINT DF_CalendarBlock_UpdatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_CalendarBlock PRIMARY KEY (user_id, block_id),
        CONSTRAINT FK_CalendarBlock_AppUser FOREIGN KEY (user_id) REFERENCES dbo.AppUser (user_id) ON DELETE CASCADE,
        CONSTRAINT CK_CalendarBlock_Range CHECK (ends_on >= starts_on),
        CONSTRAINT CK_CalendarBlock_Kind CHECK (kind IN ('off', 'busy'))
    );
    CREATE INDEX IX_CalendarBlock_User ON dbo.CalendarBlock (user_id, starts_on);
END;
GO

-- Local exploring plans (src/explore-plans.js, docs/LOCAL_EXPLORING.md): a traveller's collected places, their days and
-- day settings for one destination of a saved trip. One JSON document per plan; version guards against overwriting a
-- newer copy from another device. Plans used to live inside the saved trip (trip.explore) and are moved here by the app.
IF OBJECT_ID(N'dbo.ExplorePlan', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ExplorePlan (
        user_id UNIQUEIDENTIFIER NOT NULL,
        plan_id VARCHAR(24) NOT NULL,
        trip_tid VARCHAR(24) NOT NULL,
        doc NVARCHAR(MAX) NOT NULL,
        version INT NOT NULL CONSTRAINT DF_ExplorePlan_Version DEFAULT (1),
        created_at DATETIME2(0) NOT NULL CONSTRAINT DF_ExplorePlan_CreatedAt DEFAULT (SYSUTCDATETIME()),
        updated_at DATETIME2(0) NOT NULL CONSTRAINT DF_ExplorePlan_UpdatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_ExplorePlan PRIMARY KEY (user_id, plan_id),
        CONSTRAINT FK_ExplorePlan_AppUser FOREIGN KEY (user_id) REFERENCES dbo.AppUser (user_id) ON DELETE CASCADE
    );
    CREATE INDEX IX_ExplorePlan_Trip ON dbo.ExplorePlan (user_id, trip_tid);
END;
GO

-- Shared place catalogue (src/place-catalog.js, docs/LOCAL_EXPLORING.md stage 7): one row per real place, reused by
-- every traveller. Filled from the answers of Wikipedia/Wikidata and OpenStreetMap; texts per language in JSON.
-- lat_cell/lon_cell (0.01°, about 1 km) make "places around a point" a cheap index seek. User plans keep their own
-- priority, notes and visit time and only refer to the catalogue key.
IF OBJECT_ID(N'dbo.Place', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Place (
        place_key VARCHAR(80) NOT NULL CONSTRAINT PK_Place PRIMARY KEY,
        alt_key VARCHAR(80) NULL,
        lat DECIMAL(9, 6) NOT NULL,
        lon DECIMAL(9, 6) NOT NULL,
        lat_cell INT NOT NULL,
        lon_cell INT NOT NULL,
        category VARCHAR(20) NOT NULL,
        norm_name NVARCHAR(120) NOT NULL,
        texts NVARCHAR(MAX) NOT NULL,
        image NVARCHAR(400) NULL,
        visit_min INT NULL,
        opening_hours NVARCHAR(200) NULL,
        price NVARCHAR(120) NULL,
        accessibility VARCHAR(20) NULL,
        website NVARCHAR(300) NULL,
        source VARCHAR(20) NOT NULL,
        source_url NVARCHAR(400) NULL,
        popularity INT NULL,
        fetched_at DATETIME2(0) NOT NULL CONSTRAINT DF_Place_FetchedAt DEFAULT (SYSUTCDATETIME()),
        updated_at DATETIME2(0) NOT NULL CONSTRAINT DF_Place_UpdatedAt DEFAULT (SYSUTCDATETIME())
    );
    CREATE INDEX IX_Place_Cell ON dbo.Place (lat_cell, lon_cell) INCLUDE (category, fetched_at);
    CREATE INDEX IX_Place_Alt ON dbo.Place (alt_key) WHERE alt_key IS NOT NULL;
END;
GO

-- Paid plans (src/plans.js, src/payments.js). UserPlan: the subscription's end and the single trips paid for.
-- TripEntitlement: each trip saved to the account and what paid for it (promo, exempt, free, sub, credit).
-- Payment: every PayU payment started in the app.
IF OBJECT_ID(N'dbo.UserPlan', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.UserPlan (
        user_id UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_UserPlan PRIMARY KEY,
        subscription_until DATETIME2(0) NULL,
        trip_credits INT NOT NULL CONSTRAINT DF_UserPlan_Credits DEFAULT (0),
        updated_at DATETIME2(0) NOT NULL CONSTRAINT DF_UserPlan_UpdatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT FK_UserPlan_User FOREIGN KEY (user_id) REFERENCES dbo.AppUser (user_id) ON DELETE CASCADE
    );
END;
GO

IF OBJECT_ID(N'dbo.TripEntitlement', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.TripEntitlement (
        user_id UNIQUEIDENTIFIER NOT NULL,
        trip_id NVARCHAR(200) NOT NULL,
        source VARCHAR(10) NOT NULL,
        created_at DATETIME2(0) NOT NULL CONSTRAINT DF_TripEntitlement_CreatedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_TripEntitlement PRIMARY KEY (user_id, trip_id),
        CONSTRAINT CK_TripEntitlement_Source CHECK (source IN ('promo', 'exempt', 'free', 'sub', 'credit')),
        CONSTRAINT FK_TripEntitlement_User FOREIGN KEY (user_id) REFERENCES dbo.AppUser (user_id) ON DELETE CASCADE
    );
END;
GO

IF OBJECT_ID(N'dbo.Payment', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Payment (
        payment_id UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_Payment PRIMARY KEY,
        user_id UNIQUEIDENTIFIER NOT NULL,
        kind VARCHAR(16) NOT NULL,
        amount DECIMAL(10, 2) NOT NULL,
        status VARCHAR(32) NOT NULL,
        provider_order_id VARCHAR(64) NULL,
        created_at DATETIME2(0) NOT NULL CONSTRAINT DF_Payment_CreatedAt DEFAULT (SYSUTCDATETIME()),
        updated_at DATETIME2(0) NOT NULL CONSTRAINT DF_Payment_UpdatedAt DEFAULT (SYSUTCDATETIME()),
        completed_at DATETIME2(0) NULL,
        CONSTRAINT CK_Payment_Kind CHECK (kind IN ('subscription', 'trip'))
    );
    CREATE INDEX IX_Payment_User ON dbo.Payment (user_id, created_at DESC);
    CREATE INDEX IX_Payment_Created ON dbo.Payment (created_at DESC);
END;
GO
