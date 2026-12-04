"""Diagram catalog API."""

from .client import AgentAPI


class DiagramAPI(AgentAPI):
    _path = "/agent/diagrams"

    def tags(self):
        return self.get(self._path + "/tags")

    def query(self, *, keywords=None, tags=()):
        params = {}
        if keywords:
            params["keywords"] = keywords
        if tags:
            params["tags"] = tags
        return self.get(self._path, params=params)
