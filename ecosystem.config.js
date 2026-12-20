module.exports = {
    apps: [
        {
            name: 'Jav4Free API',
            exec_mode: 'cluster',
            instances: 'max',
            script: 'jav4free.js',
            cwd: __dirname
        },
        {
            // Runs, exits and is started again every 10 minutes: "stopped" is its normal state.
            name: 'Jav4Free Bunny sync',
            script: 'scripts/bunny-sync.js',
            cwd: __dirname,
            autorestart: false,
            cron_restart: '*/10 * * * *'
        },
        {
            // Same, every 2 hours: retries the videos that still miss some data.
            name: 'Jav4Free Metadata',
            script: 'scripts/jav-metadata.js',
            cwd: __dirname,
            autorestart: false,
            cron_restart: '7 */2 * * *'
        },
        {
            // Same, every 2 hours: uploads the covers of the videos without poster.
            name: 'Jav4Free Posters',
            script: 'scripts/jav-posters.js',
            cwd: __dirname,
            autorestart: false,
            cron_restart: '27 */2 * * *'
        },
        {
            // Same, every 2 hours, after the titles: links the preview clips already uploaded.
            name: 'Jav4Free Previews',
            script: 'scripts/jav-previews.js',
            cwd: __dirname,
            autorestart: false,
            cron_restart: '37 */2 * * *'
        },
        {
            // Same, every 2 hours: makes the portraits of the idols without poster.
            name: 'Jav4Free Idol posters',
            script: 'scripts/idol-posters.js',
            cwd: __dirname,
            autorestart: false,
            cron_restart: '47 */2 * * *'
        },
        {
            // Same, once a day: replaces the Japanese titles once r18.dev has them in English.
            name: 'Jav4Free English titles',
            script: 'scripts/jav-metadata.js',
            args: '--english-titles',
            cwd: __dirname,
            autorestart: false,
            cron_restart: '37 4 * * *'
        },
        {
            // Same, every 6 hours: checks that the videos, covers and clips answer.
            name: 'Jav4Free Links',
            script: 'scripts/jav-links.js',
            cwd: __dirname,
            autorestart: false,
            cron_restart: '52 */6 * * *'
        },
        {
            // Same, once a day (and on every deployment): copies the database.
            name: 'Jav4Free Backup',
            script: 'scripts/db-backup.sh',
            interpreter: 'bash',
            cwd: __dirname,
            autorestart: false,
            cron_restart: '17 5 * * *'
        }
    ]
}