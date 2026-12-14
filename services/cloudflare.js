const db = require('./db');
const helper = require('../helper');
const config = require('../config');
const { S3Client, ListObjectsV2Command } = require('@aws-sdk/client-s3');

let s3;

function getS3() {
    if (!s3) {
        const r2 = config.cloudflare.r2;
        if (!r2.endpoint || !r2.accessKeyId || !r2.secretAccessKey) {
            throw new Error('Cloudflare R2 is not configured (R2_ENDPOINT / CLOUDFLARE_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY).');
        }
        s3 = new S3Client({
            region: 'auto',
            endpoint: r2.endpoint,
            credentials: {
                accessKeyId: r2.accessKeyId,
                secretAccessKey: r2.secretAccessKey
            },
            // R2 does not support every default checksum of newer SDK versions.
            requestChecksumCalculation: 'WHEN_REQUIRED',
            responseChecksumValidation: 'WHEN_REQUIRED'
        });
    }
    return s3;
}

async function listBucket() {
    const client = getS3();
    let objectsS3 = [];
    let continuationToken;
    let continueWhile = true;

    while (continueWhile) {
        const filesS3 = await client.send(new ListObjectsV2Command({
            Bucket: config.cloudflare.r2.bucket,
            ContinuationToken: continuationToken
        }));
        objectsS3.push(...(filesS3.Contents || []).map(file => file.Key));
        continuationToken = filesS3.NextContinuationToken;
        continueWhile = Boolean(filesS3.IsTruncated);
    }

    let javObjects = [];

    for (let index = 0; index < objectsS3.length; index++) {
        if (objectsS3[index].includes('.mp4') && !objectsS3[index].includes('-preview')) {
            javObjects.push(objectsS3[index]);
        }
    }

    let rows = await db.query(
        `select j.code from jav.jav j`
    );

    rows = helper.emptyOrRows(rows);
    const existingCodes = new Set(rows.map(item => item.code));

    let javNotIncluded = [];

    for (let index = 0; index < javObjects.length; index++) {
        let code = javObjects[index].split('/');
        if (!existingCodes.has(code[0])) {
            javNotIncluded.push(code[0]);
        }
    }

    return {
        Response: {
            javObjects: javNotIncluded
        }
    }
}


module.exports = {
    listBucket
}
