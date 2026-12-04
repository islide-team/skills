"""Read-only diagram catalog commands for the iSlide CLI."""

from argparse import ArgumentTypeError

from api.diagram import DiagramAPI


def list_tags(args):
    return DiagramAPI(args.agent).tags()


def query(args):
    keywords = (args.keywords or "").strip()
    if any(not tag.strip() for tag in args.tag):
        raise ArgumentTypeError("--tag must not be blank")
    if not keywords and not args.tag:
        raise ArgumentTypeError("Provide --keywords or at least one --tag")
    return DiagramAPI(args.agent).query(keywords=keywords, tags=args.tag)


def register(parser):
    commands = parser.add_commands()
    tags = commands.add_parser(
        "tags",
        help="List diagram tag groups",
        description="List available diagram tag groups and their tag IDs.",
    )
    tags.set_defaults(run=list_tags)
    search = commands.add_parser(
        "query",
        help="Search for diagram references",
        description="Search for diagram references by keywords, tags, or both.",
        epilog="Example: islide diagram query --tag process --tag 3",
    )
    search.set_defaults(run=query)
    search.add_argument("--keywords", help="Optional generic search keywords")
    search.add_argument(
        "--tag",
        action="append",
        default=[],
        metavar="TAG_ID",
        help="Filter by a tag ID; repeat to send multiple tags",
    )
