// ---- IPs ----
// Displays a list of CC related game server IPs

//Imports
const { SlashCommandBuilder } = require( '@discordjs/builders' );
const { MessageFlags } = require( "discord-api-types/v10" );
const { Client } = require( 'ssh2' );
const { log } = require( '../../Modules/Utility/Utils_Log' );
const { hasPerms } = require( '../../Modules/Utility/Utils_User' );
const { readFileSync } = require( 'fs' );
const { getErrorResponse } = require( '../../Modules/Core/Core_GPT' );

//Globals
const data = new SlashCommandBuilder()
    .setName( 'updatedst' )
    .setDescription( 'Updates the DST server. :D' );

data.addBooleanOption( o => o
    .setName( 'show-log' )
    .setDescription( 'Enables verbose log in the #fishsticks-console' )
);

//Functions
async function run( fishsticks, int ) {
    if ( !hasPerms( int.member, ['Server Manager'] ) ) {
        return int.reply( { content: `${ await getErrorResponse( int.client.user.displayName, 'updatedst', 'the user did not have permission to update the server/run the command.' ) }`, flags: MessageFlags.Ephemeral } );
    }

    const verboseLog = int.options.getBoolean( 'show-log' ) || false;

    // Connecting can outlast Discord's 3 second reply window
    await int.deferReply( { flags: MessageFlags.Ephemeral } );

    try {
        await runUpdate( fishsticks, verboseLog );
    }
    catch ( err ) {
        // Full error stays in the log, since it can hold the server address
        log( 'err', `[UPDATE-DST] Update failed: ${ err.message }` );
        const reason = describeFailure( err );
        await fishsticks.CONSOLE.send( `\`\`\`[Update DST] Update failed! (${ reason })\`\`\`` );

        const quip = await getErrorResponse( int.client.user.displayName, 'updatedst', `the updater failed: ${ reason }` )
            .catch( () => 'The DST update failed.' );
        return int.editReply( { content: `${ quip }\n\`${ reason }\`` } );
    }

    log( 'info', '[UPDATE-DST] Update finished.' );
    await fishsticks.CONSOLE.send( '```[Update DST] Update done.```' );
    return int.editReply( { content: 'Job\'s done.' } );
}

/**
 * Runs the update script on the DST server.
 * Resolves only if the script exits with code 0, rejects on anything else.
 */
function runUpdate( fishsticks, verboseLog ) {
    return new Promise( ( resolve, reject ) => {
        const shell_conn = new Client();

        shell_conn.on( 'ready', async () => {
            log( 'info', '[UPDATE-DST] Shell connection online.' );

            try {
                await updateLog( fishsticks, '', true );
            }
            catch ( err ) {
                shell_conn.end();
                return reject( err );
            }

            shell_conn.exec( './updatedst.sh', ( err, stream ) => {
                if ( err ) {
                    shell_conn.end();
                    return reject( err );
                }

                stream.on( 'close', async ( code, signal ) => {
                    log( 'info', `Stream Closed (Code: ${code}) - ${signal}` );
                    shell_conn.end();

                    if ( code === 0 ) resolve();
                    else reject( Object.assign( new Error( `Script exited with code ${ code }, signal ${ signal }` ), { exitCode: code } ) );

                    if ( verboseLog ) await updateLog( fishsticks, `[Sys-Shell] [UDST] Stream Closed. (${code} - ${signal})\n` );
                } ).on( 'data', async ( str_data ) => {
                    log( 'info', `Console Out: ${str_data}` );
                    if ( verboseLog ) await updateLog( fishsticks, `${str_data}\n` );
                } ).stderr.on( 'data', async ( ste_data ) => {
                    log( 'info', `Console Err: ${ste_data}` );
                    if ( verboseLog ) await updateLog( fishsticks, `${ste_data}\n` );
                } );
            } );
        } ).on( 'error', reject ).on( 'close', () => {
            // Does nothing if the script already finished
            reject( new Error( 'Connection closed before the script finished' ) );
        } ).connect( {
            host: process.env.SSH_HOST_HOLO,
            port: process.env.SSH_PORT_HOLO,
            username: process.env.SSH_USER_HOLO,
            privateKey: readFileSync( process.env.SSH_PKEY_HOLO ),
            passphrase: process.env.SSH_PASS_HOLO
        } );
    } );
}

function describeFailure( err ) {
    if ( Number.isInteger( err.exitCode ) ) return `the script exited with code ${ err.exitCode }`;
    if ( err.level === 'client-authentication' ) return 'the server refused the login';
    if ( err.level || err.syscall === 'connect' ) return 'could not connect to the server';
    return 'see the Fishsticks log';
}

let logMessage;
let logMsgContent;

async function updateLog( fishsticks, logdata, first ) {
    if ( first ) {
        logMsgContent = '[Update DST] Running an update.\n\n';
        await fishsticks.CONSOLE.send( '```[Update DST] Running an update.```' )
            .then( msg => { logMessage = msg; } );
    }

    logMsgContent += logdata;
    logMessage.edit( `\`\`\`${logMsgContent}\`\`\`` );

    if ( logMsgContent.length >= 900 ) {
        await fishsticks.CONSOLE.send( '--' )
            .then( msg => { logMessage = msg; } );
        logMsgContent = '';
    }
}

function help() {
    return 'Updates the DST server.';
}

//Exports
module.exports = {
    name: 'updatedst',
    data,
    run,
    help
};