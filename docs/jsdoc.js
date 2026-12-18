// BigInt JSON serialization.
BigInt.prototype.toJSON = function() {
	return this.toString() + 'n';
}

module.exports = {
    plugins: ['plugins/markdown'],
    source: {
        include: [ "lib", "dist/image.js", "dist/color.js", "dist/webscraper.js", "dist/logwatcher.js" ],
        includePattern: ".+\\.js(doc|x)?$",
        excludePattern: "(^|\\/|\\\\)_"
    },
    templates: {
        cleverLinks: true,
        default: {
          includeDate: false,
          outputSourceFiles: true
        }
    },
    opts: {
        template: "node_modules/dashjsdoc",
        destination: "./docs/web",
        recurse: true,
        readme: "README.md",
        tutorials: "docs/src"
    },
    markdown: {
        idInHeadings: true,
    },
    docdash: {
        sort: true,
        search: true,
        collapse: true,
        typedefs: true,
        meta: {
            title: "Backendjs Documentation",
            description: "A Node.js library to create Web backends with minimal dependencies.",
        },
        tutorialsOrder: ["start", "reference", "api-usage", "lib-usage",
            "db-usage", "cache-usage", "aws-usage", "queue-client", "queue-usage",
            "jobs-usage", "users-usage", "sso-usage", "validate-usage", "bkjs"]
    }
};
