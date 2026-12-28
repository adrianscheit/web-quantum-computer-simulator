import { ComponentFixture, TestBed } from '@angular/core/testing';
import { GateSelectComponent } from '../gate-select.component';
import { GateViewComponent } from '../../gate-view/gate-view.component';

import { DefaultGateComponent } from './default-gate.component';

describe('DefaultGateComponent', () => {
  let component: DefaultGateComponent;
  let fixture: ComponentFixture<DefaultGateComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      declarations: [ DefaultGateComponent, GateSelectComponent, GateViewComponent ]
    })
    .compileComponents();
  });

  beforeEach(() => {
    fixture = TestBed.createComponent(DefaultGateComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
