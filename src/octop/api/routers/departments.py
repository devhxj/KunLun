"""Administrative department tree API."""

from __future__ import annotations

import asyncio
from datetime import date, datetime
from functools import partial
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, Field, StringConstraints

from octop.api.deps import get_server, require_admin
from octop.infra.errors import ErrorCode, OctopError

router = APIRouter(dependencies=[Depends(require_admin())])
DepartmentId = Annotated[int, Field(gt=0, le=2147483647)]
DepartmentDataLevel = Literal["province", "branch", "area", "station", "terminal"]


class DepartmentNameBody(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]


class CreateDepartmentBody(DepartmentNameBody):
    parent_id: DepartmentId | None = Field(
        default=None, description="Omit for a root organization."
    )


class DepartmentResponse(BaseModel):
    department_id: DepartmentId
    parent_id: DepartmentId | None = Field(
        description="Integer ID of the parent, or null for a root."
    )
    name: str
    data_level: DepartmentDataLevel | None = Field(description="Business data level, if set.")
    is_jiaguan: bool = Field(
        description="Whether this department is marked as a Jiaguan department."
    )


ProfileText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]


class DepartmentProfileDetails(BaseModel):
    full_name: ProfileText | None = None
    enabled: bool = True
    effective_date: date | None = None
    code_path: ProfileText | None = Field(
        default=None, description="Path from the source organization system."
    )
    province_company_code: ProfileText | None = None
    province_company_name: ProfileText | None = None
    city_company_code: ProfileText | None = None
    city_company_name: ProfileText | None = None
    area_code: ProfileText | None = None
    area_name: ProfileText | None = None
    site_code: ProfileText | None = None
    site_name: ProfileText | None = None
    source_station_record_id: ProfileText | None = Field(
        default=None, description="Record ID in the source station export."
    )
    source_station_id: ProfileText | None = Field(
        default=None, description="Station ID in the source system."
    )
    source_station_updated_at: ProfileText | None = Field(
        default=None, description="Update timestamp as supplied by the source system."
    )
    hos_code: ProfileText | None = None
    erp_code: ProfileText | None = None
    site_type: ProfileText | None = None
    operating_status: ProfileText | None = None
    source_site_status: ProfileText | None = None
    virtual_site: bool | None = None
    business_type_code: ProfileText | None = None
    management_type_code: ProfileText | None = None
    service_items: ProfileText | None = None
    administrative_region: ProfileText | None = None
    address: ProfileText | None = None
    contact_name: ProfileText | None = None
    contact_phone: ProfileText | None = None
    contact_email: ProfileText | None = None


class DepartmentProfileBody(DepartmentNameBody):
    sort_order: int | None = Field(default=None, ge=0, le=2147483647)
    data_level: DepartmentDataLevel | None = Field(
        default=None, description="Omit to keep the current data level. Use null to clear it."
    )
    details: DepartmentProfileDetails


class DepartmentProfileResponse(DepartmentResponse):
    sort_order: int | None
    id_path: str = Field(description="Bracketed integer IDs from the root to this department.")
    name_path: str = Field(description="Bracketed short names from the root to this department.")
    details: DepartmentProfileDetails
    updated_at: datetime | None = Field(description="Last profile save, in UTC.")


class DepartmentDataLevelBody(BaseModel):
    data_level: DepartmentDataLevel | None = Field(description="Use null to clear the level.")


class DepartmentJiaguanBody(BaseModel):
    is_jiaguan: bool = Field(strict=True, description="Set true to mark this department.")


class DepartmentAccountResponse(BaseModel):
    id: int
    username: str
    display_name: str | None
    disabled: bool
    assigned: bool = Field(description="Whether this user is bound directly to this department.")


class DepartmentMoveBody(BaseModel):
    source_parent_id: DepartmentId | None = Field(
        description="Parent shown before the drag, null for a root."
    )
    parent_id: DepartmentId | None = Field(
        description="Destination parent confirmed by the administrator."
    )
    target_id: DepartmentId = Field(description="Department used as the drop target.")
    position: Literal["before", "after", "inside"] = Field(
        description="Inside appends as the last child."
    )


@router.patch(
    "/{department_id}/position",
    status_code=204,
    summary="Move or reorder a department",
    description="Moves the entire subtree. Returns 409 for a cycle or when the confirmed parents are stale.",
)
async def move_department(
    department_id: DepartmentId, body: DepartmentMoveBody, server: Any = Depends(get_server)
) -> Response:
    result = await asyncio.get_running_loop().run_in_executor(
        None,
        server.services.repos.department_repo.move,
        department_id,
        body.source_parent_id,
        body.parent_id,
        body.target_id,
        body.position,
    )
    if result == "missing":
        raise OctopError(ErrorCode.NOT_FOUND, "department not found")
    if result == "conflict":
        raise OctopError(ErrorCode.DEPARTMENT_MOVE_CONFLICT, "invalid or stale department position")
    return Response(status_code=204)


@router.get(
    "/{department_id}/accounts",
    response_model=list[DepartmentAccountResponse],
    summary="List accounts and their membership in this department",
)
async def list_department_accounts(
    department_id: DepartmentId, server: Any = Depends(get_server)
) -> Any:
    accounts = await asyncio.get_running_loop().run_in_executor(
        None, server.services.repos.department_repo.list_accounts, department_id
    )
    if accounts is None:
        raise OctopError(ErrorCode.NOT_FOUND, "department not found")
    return accounts


@router.put(
    "/{department_id}/accounts/{user_id}",
    status_code=204,
    summary="Add an existing user to this department",
)
async def add_department_account(
    department_id: DepartmentId, user_id: int, server: Any = Depends(get_server)
) -> Response:
    added = await asyncio.get_running_loop().run_in_executor(
        None, server.services.repos.department_repo.add_account, department_id, user_id
    )
    if not added:
        raise OctopError(ErrorCode.NOT_FOUND, "department or user not found")
    return Response(status_code=204)


@router.delete(
    "/{department_id}/accounts/{user_id}",
    status_code=204,
    summary="Remove this department binding from a user",
)
async def remove_department_account(
    department_id: DepartmentId, user_id: int, server: Any = Depends(get_server)
) -> Response:
    await asyncio.get_running_loop().run_in_executor(
        None, server.services.repos.department_repo.remove_account, department_id, user_id
    )
    return Response(status_code=204)


@router.patch(
    "/{department_id}/data-level", status_code=204, summary="Set a department's data level"
)
async def set_department_data_level(
    department_id: DepartmentId, body: DepartmentDataLevelBody, server: Any = Depends(get_server)
) -> Response:
    updated = await asyncio.get_running_loop().run_in_executor(
        None,
        server.services.repos.department_repo.set_data_level,
        department_id,
        body.data_level,
    )
    if not updated:
        raise OctopError(ErrorCode.NOT_FOUND, "department not found")
    return Response(status_code=204)


@router.patch(
    "/{department_id}/jiaguan",
    status_code=204,
    summary="Set the Jiaguan flag on a department",
    description="Changes the selected department only. Descendants keep their own flags.",
)
async def set_department_jiaguan(
    department_id: DepartmentId, body: DepartmentJiaguanBody, server: Any = Depends(get_server)
) -> Response:
    updated = await asyncio.get_running_loop().run_in_executor(
        None, server.services.repos.department_repo.set_jiaguan, department_id, body.is_jiaguan
    )
    if not updated:
        raise OctopError(ErrorCode.NOT_FOUND, "department not found")
    return Response(status_code=204)


@router.get("", response_model=list[DepartmentResponse], summary="List organization departments")
async def list_departments(server: Any = Depends(get_server)) -> Any:
    return await asyncio.get_running_loop().run_in_executor(
        None, server.services.repos.department_repo.list_all
    )


@router.post(
    "",
    status_code=201,
    response_model=DepartmentResponse,
    summary="Create an organization or department",
)
async def create_department(body: CreateDepartmentBody, server: Any = Depends(get_server)) -> Any:
    row = await asyncio.get_running_loop().run_in_executor(
        None, server.services.repos.department_repo.create, body.name, body.parent_id
    )
    if row is None:
        raise OctopError(ErrorCode.NOT_FOUND, "parent department not found")
    return row


@router.patch("/{department_id}", response_model=DepartmentResponse, summary="Rename a department")
async def rename_department(
    department_id: DepartmentId, body: DepartmentNameBody, server: Any = Depends(get_server)
) -> Any:
    row = await asyncio.get_running_loop().run_in_executor(
        None, server.services.repos.department_repo.rename, department_id, body.name
    )
    if row is None:
        raise OctopError(ErrorCode.NOT_FOUND, "department not found")
    return row


@router.get("/{department_id}/profile", summary="Get a department profile")
async def get_department_profile(
    department_id: DepartmentId, server: Any = Depends(get_server)
) -> DepartmentProfileResponse:
    result = await asyncio.get_running_loop().run_in_executor(
        None, server.services.repos.department_repo.get_profile, department_id
    )
    if result is None:
        raise OctopError(ErrorCode.NOT_FOUND, "department not found")
    row, profile = result
    response = DepartmentResponse.model_validate(row, from_attributes=True)
    return DepartmentProfileResponse(
        **response.model_dump(),
        sort_order=profile.sort_order,
        id_path=profile.id_path,
        name_path=profile.name_path,
        details=DepartmentProfileDetails.model_validate_json(profile.details_json),
        updated_at=datetime.fromisoformat(profile.updated_at) if profile.updated_at else None,
    )


@router.put("/{department_id}/profile", summary="Save a department profile")
async def save_department_profile(
    department_id: DepartmentId, body: DepartmentProfileBody, server: Any = Depends(get_server)
) -> DepartmentProfileResponse:
    result = await asyncio.get_running_loop().run_in_executor(
        None,
        partial(
            server.services.repos.department_repo.save_profile,
            department_id,
            body.name,
            body.sort_order,
            body.details.model_dump_json(),
            data_level=body.data_level,
            update_data_level="data_level" in body.model_fields_set,
        ),
    )
    if result is None:
        raise OctopError(ErrorCode.NOT_FOUND, "department not found")
    row, profile = result
    response = DepartmentResponse.model_validate(row, from_attributes=True)
    return DepartmentProfileResponse(
        **response.model_dump(),
        sort_order=profile.sort_order,
        id_path=profile.id_path,
        name_path=profile.name_path,
        details=DepartmentProfileDetails.model_validate_json(profile.details_json),
        updated_at=datetime.fromisoformat(profile.updated_at) if profile.updated_at else None,
    )


@router.delete("/{department_id}", status_code=204, summary="Delete a department without children")
async def delete_department(
    department_id: DepartmentId, server: Any = Depends(get_server)
) -> Response:
    result = await asyncio.get_running_loop().run_in_executor(
        None, server.services.repos.department_repo.delete, department_id
    )
    if result == "missing":
        raise OctopError(ErrorCode.NOT_FOUND, "department not found")
    if result == "has_children":
        raise OctopError(ErrorCode.DEPARTMENT_HAS_CHILDREN, "department has children")
    return Response(status_code=204)
