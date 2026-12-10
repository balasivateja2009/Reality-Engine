#include "Player/REResearcherPawn.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "GameFramework/PlayerController.h"
#include "CollisionQueryParams.h"
#include "Components/CapsuleComponent.h"
#include "Components/InputComponent.h"
#include "Engine/World.h"
#include "Core/REWorldManagerSubsystem.h"
#include "RealityEngine.h"

AREResearcherPawn::AREResearcherPawn()
{
    SpringArm = CreateDefaultSubobject<USpringArmComponent>(TEXT("SpringArm"));
    SpringArm->SetupAttachment(RootComponent); SpringArm->TargetArmLength = 0.0f; SpringArm->bUsePawnControlRotation = true; SpringArm->SetRelativeLocation(FVector(0, 0, 56));
    CameraComp = CreateDefaultSubobject<UCameraComponent>(TEXT("Camera"));
    CameraComp->SetupAttachment(SpringArm, USpringArmComponent::SocketName);
    CameraComp->SetFieldOfView(90.0f);
    GetCharacterMovement()->MaxWalkSpeed = 390.0f;
    GetCharacterMovement()->MaxFlySpeed = 1250.0f;
    GetCharacterMovement()->GetNavAgentPropertiesRef().bCanCrouch = true;
}

void AREResearcherPawn::SetupPlayerInputComponent(UInputComponent* PIC)
{
    Super::SetupPlayerInputComponent(PIC);
    PIC->BindAxis(TEXT("MoveForward"), this, &AREResearcherPawn::MoveForward);
    PIC->BindAxis(TEXT("MoveRight"), this, &AREResearcherPawn::MoveRight);
    PIC->BindAxis(TEXT("MoveUp"), this, &AREResearcherPawn::MoveUp);
    PIC->BindAxis(TEXT("Turn"), this, &APawn::AddControllerYawInput);
    PIC->BindAxis(TEXT("LookUp"), this, &APawn::AddControllerPitchInput);
    PIC->BindAction(TEXT("Jump"), IE_Pressed, this, &ACharacter::Jump);
    PIC->BindAction(TEXT("ToggleFly"), IE_Pressed, this, &AREResearcherPawn::ToggleFlyMode);
    PIC->BindAction(TEXT("SwitchCamera"), IE_Pressed, this, &AREResearcherPawn::SwitchCameraMode);
    PIC->BindAction(TEXT("GrabOrSelect"), IE_Pressed, this, &AREResearcherPawn::SelectOrGrabEntity);
    PIC->BindAction(TEXT("Teleport"), IE_Pressed, this, &AREResearcherPawn::TeleportAlongView);
    PIC->BindAction(TEXT("TogglePauseSim"), IE_Pressed, this, &AREResearcherPawn::HandleTogglePauseSim);
    PIC->BindAction(TEXT("Undo"), IE_Pressed, this, &AREResearcherPawn::HandleUndo);
    PIC->BindAction(TEXT("Redo"), IE_Pressed, this, &AREResearcherPawn::HandleRedo);
    PIC->BindAction(TEXT("Sprint"), IE_Pressed, this, &AREResearcherPawn::StartSprint);
    PIC->BindAction(TEXT("Sprint"), IE_Released, this, &AREResearcherPawn::StopSprint);
    PIC->BindAction(TEXT("Crouch"), IE_Pressed, this, &AREResearcherPawn::StartCrouch);
    PIC->BindAction(TEXT("Crouch"), IE_Released, this, &AREResearcherPawn::StopCrouch);
    PIC->BindAction(TEXT("StepSim"), IE_Pressed, this, &AREResearcherPawn::StepSimulation);
    PIC->BindAction(TEXT("ToggleOverlays"), IE_Pressed, this, &AREResearcherPawn::ToggleOverlays);
    PIC->BindAction(TEXT("MoveSelected"), IE_Pressed, this, &AREResearcherPawn::MoveSelectionAlongView);
    PIC->BindAction(TEXT("ScientificTools"), IE_Pressed, this, &AREResearcherPawn::ToggleTools);
}

void AREResearcherPawn::MoveForward(float V)
{
    if (FMath::IsNearlyZero(V)) return;
    const FVector Direction = GetCharacterMovement()->IsFlying() ? CameraComp->GetForwardVector()
        : FRotator(0, GetControlRotation().Yaw, 0).Vector();
    AddMovementInput(Direction, V);
}
void AREResearcherPawn::MoveRight(float V) { if (!FMath::IsNearlyZero(V)) AddMovementInput(CameraComp->GetRightVector(), V); }
void AREResearcherPawn::MoveUp(float V) { if (FMath::Abs(V) > KINDA_SMALL_NUMBER && GetCharacterMovement()->MovementMode == MOVE_Flying) AddMovementInput(FVector::UpVector, V); }
void AREResearcherPawn::SwitchCameraMode()
{
    const bool bThirdPerson = CameraMode != ERECameraMode::ThirdPerson;
    CameraMode = bThirdPerson ? ERECameraMode::ThirdPerson : ERECameraMode::FirstPerson;
    SpringArm->TargetArmLength = bThirdPerson ? 320.0f : 0.0f;
}
void AREResearcherPawn::ToggleFlyMode() { auto* M = GetCharacterMovement(); M->SetMovementMode(M->MovementMode == MOVE_Flying ? MOVE_Walking : MOVE_Flying); }
void AREResearcherPawn::TeleportAlongView()
{
    FHitResult Hit;
    const FVector Start = CameraComp->GetComponentLocation();
    if (GetWorld()->LineTraceSingleByChannel(Hit, Start, Start + CameraComp->GetForwardVector() * 10000.0, ECC_Visibility, FCollisionQueryParams(SCENE_QUERY_STAT(ResearchTeleport), false, this))
        && Hit.ImpactNormal.Z > 0.65)
        TeleportTo(Hit.ImpactPoint + FVector(0, 0, GetCapsuleComponent()->GetScaledCapsuleHalfHeight() + 2), GetActorRotation());
}
void AREResearcherPawn::SelectOrGrabEntity()
{
    if (const auto* PC = Cast<APlayerController>(GetController()); PC && PC->bShowMouseCursor) return;
    FHitResult Hit;
    const FVector Start = CameraComp->GetComponentLocation();
    GetWorld()->LineTraceSingleByChannel(Hit, Start, Start + CameraComp->GetForwardVector() * 4000.0, ECC_Visibility, FCollisionQueryParams(SCENE_QUERY_STAT(ResearchSelection), false, this));
    if (auto* Manager = GetWorld()->GetSubsystem<UREWorldManagerSubsystem>())
        Manager->SelectEntity(Cast<AREPhysicalEntityActor>(Hit.GetActor()));
}
void AREResearcherPawn::HandleTogglePauseSim() { if (auto* WM = GetWorld()->GetSubsystem<UREWorldManagerSubsystem>()) WM->TogglePause(); }
void AREResearcherPawn::HandleUndo() { if (auto* WM = GetWorld()->GetSubsystem<UREWorldManagerSubsystem>()) WM->RequestUndo(); }
void AREResearcherPawn::HandleRedo() { if (auto* WM = GetWorld()->GetSubsystem<UREWorldManagerSubsystem>()) WM->RequestRedo(); }
void AREResearcherPawn::StartSprint() { GetCharacterMovement()->MaxWalkSpeed = 780.0f; }
void AREResearcherPawn::StopSprint() { GetCharacterMovement()->MaxWalkSpeed = 390.0f; }
void AREResearcherPawn::StartCrouch() { Crouch(); }
void AREResearcherPawn::StopCrouch() { UnCrouch(); }
void AREResearcherPawn::StepSimulation() { if (auto* WM = GetWorld()->GetSubsystem<UREWorldManagerSubsystem>()) WM->StepOnce(); }
void AREResearcherPawn::ToggleOverlays() { if (auto* WM = GetWorld()->GetSubsystem<UREWorldManagerSubsystem>()) WM->ToggleOverlays(); }

void AREResearcherPawn::MoveSelectionAlongView()
{
    if (const auto* PC = Cast<APlayerController>(GetController()); PC && PC->bShowMouseCursor) return;
    auto* Manager = GetWorld()->GetSubsystem<UREWorldManagerSubsystem>();
    if (!Manager) return;
    const auto* Selected = Manager->GetSelectedEntity();
    if (!Selected) return;
    FCollisionQueryParams Query(SCENE_QUERY_STAT(ResearchPlacement), false, this);
    Query.AddIgnoredActor(Selected);
    const FVector Start = CameraComp->GetComponentLocation();
    FHitResult Hit;
    if (GetWorld()->LineTraceSingleByChannel(Hit, Start, Start + CameraComp->GetForwardVector() * 1200.0, ECC_Visibility, Query) && Hit.ImpactNormal.Z > 0.65)
    {
        FVector BoundsCenter, HalfExtent;
        Selected->GetActorBounds(true, BoundsCenter, HalfExtent);
        Manager->MoveSelectedEntity(Hit.ImpactPoint + FVector(0, 0, HalfExtent.Z + 1.0));
    }
}

void AREResearcherPawn::ToggleTools()
{
    if (auto* Game = GetWorld()->GetAuthGameMode<ARERealityGameMode>()) Game->ToggleTools();
}
