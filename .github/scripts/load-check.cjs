// Requires every bot file once, so a dependency that breaks on import fails CI.
const { readdirSync } = require( 'node:fs' );
const { join, relative } = require( 'node:path' );

const root = join( __dirname, '..', '..' );
const failures = [];
let loaded = 0;

process.on( 'uncaughtException', err => failures.push( `async: ${err.message}` ) );
process.on( 'unhandledRejection', err => failures.push( `async: ${err?.message ?? err}` ) );

for ( const dir of [ 'Commands', 'Modules', 'Events' ] ) {
  for ( const file of readdirSync( join( root, dir ), { recursive: true } ) ) {
    if ( !file.endsWith( '.js' ) ) continue;
    const path = join( root, dir, file );
    try {
      require( path );
      loaded++;
    }
    catch ( err ) {
      failures.push( `${relative( root, path )}: ${err.message}` );
    }
  }
}

// Give anything started on load a moment to fail
setTimeout( () => {
  console.log( `Loaded ${loaded} files, ${failures.length} failed.` );
  failures.forEach( f => console.error( `  ${f}` ) );
  process.exit( failures.length || !loaded ? 1 : 0 );
}, 2000 );
