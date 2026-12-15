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
        }
    ]
}