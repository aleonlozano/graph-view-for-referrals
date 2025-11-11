from django.urls import path
from . import views

urlpatterns = [
    path("referidos/", views.referidos_view, name="referidos_view"),
    path("api/referidos/<str:node_id>/", views.referidos_api, name="referidos_api"),
    path("api/export_xlsx/<str:node_id>/", views.export_xlsx, name="export_xlsx"),
    path("api/export_xlsx_direct/<str:node_id>/", views.export_xlsx_direct, name="export_xlsx_direct"),
]
